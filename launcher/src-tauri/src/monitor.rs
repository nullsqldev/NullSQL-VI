//! Live hardware readings for the Monitor page: the graphics card through
//! NVIDIA's management library (nvml.dll, installed with the driver), the
//! processor, memory and the game's own process through Windows.
//! Every reading is optional: a value Windows or the driver does not give
//! is left out, never guessed.

use serde::Serialize;

#[derive(Serialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GpuSample {
    pub name: Option<String>,
    pub temp_c: Option<u32>,
    /// Share of time the card was busy, in percent.
    pub load_pct: Option<u32>,
    /// Share of time the memory controller was busy, in percent.
    pub mem_load_pct: Option<u32>,
    pub vram_used_bytes: Option<u64>,
    pub vram_total_bytes: Option<u64>,
    pub power_w: Option<f64>,
    pub power_limit_w: Option<f64>,
    pub core_mhz: Option<u32>,
    pub mem_mhz: Option<u32>,
    pub fan_pct: Option<u32>,
    /// Why the card runs below its top clock right now, in plain words.
    pub limits: Vec<&'static str>,
    pub driver: Option<String>,
}

#[derive(Serialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GameSample {
    pub pid: u32,
    /// Share of the whole processor the game uses, in percent.
    pub cpu_pct: Option<f64>,
    pub ram_bytes: Option<u64>,
    pub threads: Option<u32>,
}

#[derive(Serialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sample {
    pub at_ms: u64,
    pub gpu: Option<GpuSample>,
    pub cpu_pct: Option<f64>,
    pub ram_used_bytes: Option<u64>,
    pub ram_total_bytes: Option<u64>,
    pub game: Option<GameSample>,
}

/// Decode NVML's clock event reasons into words (`nvmlClocksEventReasons`).
pub(crate) fn limit_words(mask: u64) -> Vec<&'static str> {
    const WORDS: [(u64, &str); 6] = [
        (0x4, "power limit"),
        (0x20, "temperature (software)"),
        (0x40, "temperature (hardware)"),
        (0x8, "hardware slowdown"),
        (0x80, "power brake"),
        (0x100, "display clock"),
    ];
    WORDS.iter().filter(|(bit, _)| mask & bit != 0).map(|(_, word)| *word).collect()
}

/// The busy share between two readings of (busy, total) time.
pub(crate) fn share(before: (u64, u64), after: (u64, u64)) -> Option<f64> {
    let busy = after.0.checked_sub(before.0)?;
    let total = after.1.checked_sub(before.1)?;
    (total > 0).then(|| (busy as f64 / total as f64 * 100.0).clamp(0.0, 100.0))
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::ffi::{c_char, c_void};
    use std::sync::{Mutex, OnceLock};
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::{
        GetProcessTimes, GetSystemTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
    };
    use windows::core::{s, w};

    type Device = *mut c_void;
    #[repr(C)]
    #[derive(Default)]
    struct Utilization {
        gpu: u32,
        memory: u32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Memory {
        total: u64,
        free: u64,
        used: u64,
    }

    /// The NVML entry points this page uses, resolved once.
    struct Nvml {
        device: Device,
        temperature: unsafe extern "C" fn(Device, u32, *mut u32) -> i32,
        utilization: unsafe extern "C" fn(Device, *mut Utilization) -> i32,
        memory: unsafe extern "C" fn(Device, *mut Memory) -> i32,
        power: unsafe extern "C" fn(Device, *mut u32) -> i32,
        power_limit: unsafe extern "C" fn(Device, *mut u32) -> i32,
        clock: unsafe extern "C" fn(Device, u32, *mut u32) -> i32,
        fan: unsafe extern "C" fn(Device, *mut u32) -> i32,
        reasons: unsafe extern "C" fn(Device, *mut u64) -> i32,
        name: Option<String>,
        driver: Option<String>,
    }
    // SAFETY: NVML is thread-safe; the handle is only read.
    unsafe impl Send for Nvml {}
    unsafe impl Sync for Nvml {}

    fn read_text(call: impl FnOnce(*mut c_char, u32) -> i32) -> Option<String> {
        let mut buffer = [0u8; 96];
        (call(buffer.as_mut_ptr().cast(), buffer.len() as u32) == 0).then(|| {
            let end = buffer.iter().position(|&b| b == 0).unwrap_or(buffer.len());
            String::from_utf8_lossy(&buffer[..end]).trim().to_owned()
        })
    }

    fn load_nvml() -> Option<Nvml> {
        // SAFETY: nvml.dll comes from System32 only; every symbol is checked
        // before use and called with the signature NVML documents.
        unsafe {
            let module = LoadLibraryExW(w!("nvml.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
            macro_rules! sym {
                ($name:expr) => {
                    std::mem::transmute::<unsafe extern "system" fn() -> isize, _>(GetProcAddress(module, $name)?)
                };
            }
            let init: unsafe extern "C" fn() -> i32 = sym!(s!("nvmlInit_v2"));
            if init() != 0 {
                return None;
            }
            let by_index: unsafe extern "C" fn(u32, *mut Device) -> i32 = sym!(s!("nvmlDeviceGetHandleByIndex_v2"));
            let mut device: Device = std::ptr::null_mut();
            if by_index(0, &mut device) != 0 || device.is_null() {
                return None;
            }
            let get_name: unsafe extern "C" fn(Device, *mut c_char, u32) -> i32 = sym!(s!("nvmlDeviceGetName"));
            let get_driver: unsafe extern "C" fn(*mut c_char, u32) -> i32 = sym!(s!("nvmlSystemGetDriverVersion"));
            Some(Nvml {
                device,
                temperature: sym!(s!("nvmlDeviceGetTemperature")),
                utilization: sym!(s!("nvmlDeviceGetUtilizationRates")),
                memory: sym!(s!("nvmlDeviceGetMemoryInfo")),
                power: sym!(s!("nvmlDeviceGetPowerUsage")),
                power_limit: sym!(s!("nvmlDeviceGetEnforcedPowerLimit")),
                clock: sym!(s!("nvmlDeviceGetClockInfo")),
                fan: sym!(s!("nvmlDeviceGetFanSpeed")),
                reasons: sym!(s!("nvmlDeviceGetCurrentClocksThrottleReasons")),
                name: read_text(|buffer, size| get_name(device, buffer, size)),
                driver: read_text(|buffer, size| get_driver(buffer, size)),
            })
        }
    }

    fn nvml() -> Option<&'static Nvml> {
        static NVML: OnceLock<Option<Nvml>> = OnceLock::new();
        NVML.get_or_init(load_nvml).as_ref()
    }

    fn gpu() -> Option<GpuSample> {
        let n = nvml()?;
        let mut out = GpuSample { name: n.name.clone(), driver: n.driver.clone(), ..GpuSample::default() };
        // SAFETY: the device handle came from NVML and each out-pointer is a live local.
        unsafe {
            let mut v = 0u32;
            if (n.temperature)(n.device, 0, &mut v) == 0 {
                out.temp_c = Some(v);
            }
            let mut u = Utilization::default();
            if (n.utilization)(n.device, &mut u) == 0 {
                out.load_pct = Some(u.gpu);
                out.mem_load_pct = Some(u.memory);
            }
            let mut m = Memory::default();
            if (n.memory)(n.device, &mut m) == 0 && m.total > 0 {
                out.vram_used_bytes = Some(m.used);
                out.vram_total_bytes = Some(m.total);
            }
            if (n.power)(n.device, &mut v) == 0 {
                out.power_w = Some(f64::from(v) / 1000.0);
            }
            if (n.power_limit)(n.device, &mut v) == 0 {
                out.power_limit_w = Some(f64::from(v) / 1000.0);
            }
            if (n.clock)(n.device, 0, &mut v) == 0 {
                out.core_mhz = Some(v);
            }
            if (n.clock)(n.device, 2, &mut v) == 0 {
                out.mem_mhz = Some(v);
            }
            if (n.fan)(n.device, &mut v) == 0 {
                out.fan_pct = Some(v);
            }
            let mut mask = 0u64;
            if (n.reasons)(n.device, &mut mask) == 0 {
                out.limits = limit_words(mask);
            }
        }
        Some(out)
    }

    fn ticks(time: FILETIME) -> u64 {
        (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
    }

    /// The last readings the processor shares are measured against.
    struct Previous {
        system: Option<(u64, u64)>,
        game: Option<(u32, u64, u64)>,
    }
    static PREVIOUS: Mutex<Previous> = Mutex::new(Previous { system: None, game: None });

    fn system_times() -> Option<(u64, u64)> {
        let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
        // SAFETY: plain out-pointers to locals.
        unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.ok()?;
        let total = ticks(kernel) + ticks(user); // kernel time includes idle time
        Some((total - ticks(idle), total))
    }

    /// The process the game runs in: vodka.exe (the title is hosted inside it).
    fn game_pid() -> Option<(u32, u32)> {
        // SAFETY: a snapshot handle we close; the entry size is set as required.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
            let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut found = None;
            if Process32FirstW(snapshot, &mut entry).is_ok() {
                loop {
                    let end = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase();
                    if name == "vodka.exe" || name == "larp.exe" {
                        found = Some((entry.th32ProcessID, entry.cntThreads));
                        break;
                    }
                    if Process32NextW(snapshot, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snapshot);
            found
        }
    }

    fn game(system: Option<(u64, u64)>, previous: &mut Previous) -> Option<GameSample> {
        let Some((pid, threads)) = game_pid() else {
            previous.game = None;
            return None;
        };
        let mut sample = GameSample { pid, threads: Some(threads), ..GameSample::default() };
        // SAFETY: the handle is closed below; out-pointers are locals.
        unsafe {
            let process: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, false, pid).ok()?;
            let mut memory = PROCESS_MEMORY_COUNTERS { cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
            if K32GetProcessMemoryInfo(process, &mut memory, memory.cb).as_bool() {
                sample.ram_bytes = Some(memory.WorkingSetSize as u64);
            }
            let (mut created, mut exited, mut kernel, mut user) =
                (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
            if GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user).is_ok()
                && let Some((_, total)) = system
            {
                let busy = ticks(kernel) + ticks(user);
                if let Some((last_pid, last_busy, last_total)) = previous.game
                    && last_pid == pid
                {
                    sample.cpu_pct = share((last_busy, last_total), (busy, total));
                }
                previous.game = Some((pid, busy, total));
            }
            let _ = CloseHandle(process);
        }
        Some(sample)
    }

    pub(crate) fn sample() -> Sample {
        let at_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64);
        let mut out = Sample { at_ms, gpu: gpu(), ..Sample::default() };
        let mut previous = PREVIOUS.lock().unwrap_or_else(|e| e.into_inner());
        let system = system_times();
        if let (Some(before), Some(after)) = (previous.system, system) {
            out.cpu_pct = share(before, after);
        }
        out.game = game(system, &mut previous);
        // The game's share is of every logical processor's time, like Task Manager's.
        previous.system = system;
        drop(previous);
        let mut memory = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        // SAFETY: dwLength is set as the API requires.
        if unsafe { GlobalMemoryStatusEx(&mut memory) }.is_ok() {
            out.ram_total_bytes = Some(memory.ullTotalPhys);
            out.ram_used_bytes = Some(memory.ullTotalPhys - memory.ullAvailPhys);
        }
        out
    }
}

#[cfg(windows)]
pub(crate) use win::sample;

#[cfg(not(windows))]
pub(crate) fn sample() -> Sample {
    Sample::default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clock_limits_read_as_words_and_shares_need_time_to_pass() {
        assert_eq!(limit_words(0), Vec::<&str>::new());
        assert_eq!(limit_words(0x4 | 0x40), ["power limit", "temperature (hardware)"]);
        assert_eq!(share((10, 100), (60, 200)), Some(50.0));
        assert_eq!(share((10, 100), (10, 100)), None);
        assert_eq!(share((50, 200), (10, 100)), None);
    }

    #[test]
    fn a_sample_never_fails() {
        let first = sample();
        let second = sample();
        assert!(second.at_ms >= first.at_ms);
    }
}
