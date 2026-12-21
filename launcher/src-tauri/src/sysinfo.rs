use serde::Serialize;

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SystemSummary {
    pub cpu: Option<String>,
    pub ram_bytes: Option<u64>,
    /// The primary display's current mode.
    pub display_width: Option<u32>,
    pub display_height: Option<u32>,
    pub refresh_hz: Option<u32>,
}

#[cfg(windows)]
pub(crate) fn detect() -> SystemSummary {
    use windows::Win32::System::Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW};
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::Graphics::Gdi::{DEVMODEW, ENUM_CURRENT_SETTINGS, EnumDisplaySettingsW};
    use windows::core::{HSTRING, PCWSTR};

    let mut summary = SystemSummary::default();
    let key = HSTRING::from(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
    let name = HSTRING::from("ProcessorNameString");
    let mut data = vec![0u16; 256];
    let mut size = (data.len() * 2) as u32;
    // SAFETY: size is the writable byte capacity of the UTF-16 buffer.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            &key,
            &name,
            RRF_RT_REG_SZ,
            None,
            Some(data.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if status.is_ok() {
        let len = data.iter().position(|&c| c == 0).unwrap_or(data.len());
        let text = String::from_utf16_lossy(&data[..len]);
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if !text.is_empty() {
            summary.cpu = Some(text);
        }
    }
    let mut mem = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // SAFETY: dwLength is set as the API requires.
    if unsafe { GlobalMemoryStatusEx(&mut mem) }.is_ok() {
        summary.ram_bytes = Some(mem.ullTotalPhys);
    }
    let mut mode = DEVMODEW {
        dmSize: std::mem::size_of::<DEVMODEW>() as u16,
        ..Default::default()
    };
    // SAFETY: dmSize is set as the API requires; a null device name means the primary display.
    if unsafe { EnumDisplaySettingsW(PCWSTR::null(), ENUM_CURRENT_SETTINGS, &mut mode) }.as_bool()
        && mode.dmPelsWidth > 0
        && mode.dmPelsHeight > 0
    {
        summary.display_width = Some(mode.dmPelsWidth);
        summary.display_height = Some(mode.dmPelsHeight);
        // 0 and 1 mean "the hardware default", not a rate.
        summary.refresh_hz = (mode.dmDisplayFrequency > 1).then_some(mode.dmDisplayFrequency);
    }
    summary
}

#[cfg(not(windows))]
pub(crate) fn detect() -> SystemSummary {
    SystemSummary::default()
}
