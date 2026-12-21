--!strict
-- NullSQL Menu: a small mod menu for story mode, in the launcher's colours.
--
-- F4 (or RB + D-pad left) opens and closes it.
-- Up / Down (D-pad) move, Enter or Space (A) switches, Backspace (B) closes.
--
-- Every option is plain game natives, applied again every few frames while it
-- is on and undone once when it is switched off. Choices are kept between
-- sessions (scripts/.data/nullsql_menu.json).
--
-- Part of VODKA NullSQL (GPL-3.0). Font: Archivo (SIL OFL 1.1, see licenses).

local NAME = "nullsql_menu"

local function log(message: string)
    vise.log(NAME .. ": " .. message)
end

if not vise.native.available() then
    log("natives are not available here; nothing to do")
    return
end

local call = vise.native.call

-- ---------------------------------------------------------------- options

type Row = {
    kind: "section" | "toggle" | "action",
    id: string?,
    label: string,
    hint: string?,
}

local ROWS: { Row } = {
    { kind = "section", label = "PLAYER" },
    { kind = "toggle", id = "god", label = "God mode", hint = "Nothing can hurt you." },
    { kind = "toggle", id = "regen", label = "Health regeneration", hint = "Health comes back quickly by itself." },
    { kind = "toggle", id = "stamina", label = "Infinite stamina", hint = "Run, swim and climb without getting tired." },
    { kind = "toggle", id = "breath", label = "Unlimited breath", hint = "Stay under water as long as you like." },
    { kind = "toggle", id = "ragdoll", label = "No ragdoll", hint = "You stay on your feet." },
    { kind = "toggle", id = "wanted", label = "Never wanted", hint = "The police lose interest at once." },
    { kind = "section", label = "WEAPONS" },
    { kind = "toggle", id = "ammo", label = "Infinite ammo", hint = "No reloading, the clip never empties." },
    { kind = "section", label = "VEHICLE" },
    { kind = "toggle", id = "car_god", label = "Indestructible vehicle", hint = "The vehicle you drive takes no damage." },
    { kind = "action", id = "repair", label = "Repair vehicle", hint = "Fixes and cleans the vehicle you are in." },
    { kind = "section", label = "QUICK" },
    { kind = "action", id = "heal", label = "Full health", hint = "Refills your health." },
    { kind = "action", id = "clear_wanted", label = "Clear wanted level", hint = "Removes your wanted stars." },
}

local on: { [string]: boolean } = {}
do
    local saved = vise.storage.get("on")
    if type(saved) == "table" then
        for _, row in ROWS do
            if row.kind == "toggle" and row.id ~= nil and saved[row.id] == true then
                on[row.id] = true
            end
        end
    end
end

local function save()
    local copy: { [string]: boolean } = {}
    for id, value in on do
        if value then
            copy[id] = true
        end
    end
    vise.storage.set("on", copy)
end

-- Work for the game thread: actions picked and options switched off.
local pending_actions: { string } = {}
local pending_off: { string } = {}

-- ---------------------------------------------------------------- game side

local function player_ped(): string?
    local ok, ped = pcall(call, "PLAYER::PLAYER_PED_ID", "->h")
    if ok and vise.native.handle_valid(ped) then
        return ped
    end
    return nil
end

local function vehicle_of(ped: string): string?
    local ok, veh = pcall(call, "PED::GET_VEHICLE_PED_IS_USING", "h,b->h", ped, false)
    if not ok or not vise.native.handle_valid(veh) then
        return nil
    end
    local ok_e, exists = pcall(call, "ENTITY::DOES_ENTITY_EXIST", "h->b", veh)
    if ok_e and exists == true then
        return veh
    end
    return nil
end

local function health(ped: string): (number?, number?)
    local ok_h, hp = pcall(call, "ENTITY::GET_ENTITY_HEALTH", "h->i32", ped)
    local ok_m, max = pcall(call, "ENTITY::GET_ENTITY_MAX_HEALTH", "h,b->i32", ped, false)
    if ok_h and ok_m and type(hp) == "number" and type(max) == "number" and max > 0 then
        return hp, max
    end
    return nil, nil
end

local function set_health(ped: string, hp: number)
    pcall(call, "ENTITY::SET_ENTITY_HEALTH", "h,i32,u64,u64,b,b->", ped, math.floor(hp),
        "0x0000000000000000", "0x0000000000000000", false, false)
end

local toast_text = ""
local toast_until = 0.0

local function toast(text: string)
    toast_text = text
    toast_until = vise.time.clock() + 2.5
end

local last_vehicle: string? = nil
local frame = 0
local regen_at = 0.0

local function undo(id: string, ped: string)
    if id == "god" then
        pcall(call, "ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", ped, false)
    elseif id == "ragdoll" then
        pcall(call, "PED::SET_PED_CAN_RAGDOLL", "h,b->", ped, true)
    elseif id == "breath" then
        pcall(call, "PED::SET_PED_MAX_TIME_UNDERWATER", "h,f32->", ped, 10.0)
    elseif id == "ammo" then
        pcall(call, "WEAPON::_SET_PED_INFINITE_AMMO_CLIP", "h,b->", ped, false)
        pcall(call, "WEAPON::_SET_PED_INFINITE_AMMO_ALL", "h,b->", ped, false)
    elseif id == "car_god" then
        local veh = last_vehicle
        if veh ~= nil then
            pcall(call, "ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", veh, false)
            pcall(call, "ENTITY::SET_ENTITY_CAN_BE_DAMAGED", "h,b->", veh, true)
        end
    end
end

local function run(id: string, ped: string)
    if id == "heal" then
        local _, max = health(ped)
        if max ~= nil then
            set_health(ped, max)
            toast("Health refilled")
        end
    elseif id == "clear_wanted" then
        pcall(call, "PLAYER::CLEAR_PLAYER_WANTED_LEVEL", "h->", ped)
        toast("Wanted level cleared")
    elseif id == "repair" then
        local veh = vehicle_of(ped)
        if veh == nil then
            toast("You are not in a vehicle")
            return
        end
        pcall(call, "VEHICLE::SET_VEHICLE_FIXED", "h->", veh)
        pcall(call, "VEHICLE::SET_VEHICLE_DIRT_LEVEL", "h,f32->", veh, 0.0)
        toast("Vehicle repaired")
    end
end

local function keep(ped: string, now: number)
    if on.god and frame % 30 == 0 then
        pcall(call, "ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", ped, true)
    end
    if on.stamina and frame % 20 == 0 then
        pcall(call, "PED::CHANGE_PED_STAMINA", "h,f32->b", ped, 100.0)
    end
    if on.breath and frame % 60 == 0 then
        pcall(call, "PED::SET_PED_MAX_TIME_UNDERWATER", "h,f32->", ped, 100000.0)
    end
    if on.ragdoll then
        pcall(call, "PED::SET_PED_CAN_RAGDOLL", "h,b->", ped, false)
    end
    if on.wanted and frame % 15 == 0 then
        pcall(call, "PLAYER::CLEAR_PLAYER_WANTED_LEVEL", "h->", ped)
    end
    if on.ammo and frame % 60 == 0 then
        pcall(call, "WEAPON::_SET_PED_INFINITE_AMMO_CLIP", "h,b->", ped, true)
        pcall(call, "WEAPON::_SET_PED_INFINITE_AMMO_ALL", "h,b->", ped, true)
    end
    if on.regen and now >= regen_at then
        regen_at = now + 0.25
        local hp, max = health(ped)
        -- Not on a dead player: dying and its screens stay the game's.
        if hp ~= nil and max ~= nil and hp > 0 and hp < max then
            set_health(ped, math.min(max, hp + math.max(1, max * 0.025)))
        end
    end
    if on.car_god and frame % 30 == 0 then
        local veh = vehicle_of(ped)
        if veh ~= nil then
            last_vehicle = veh
            pcall(call, "ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", veh, true)
            pcall(call, "ENTITY::SET_ENTITY_CAN_BE_DAMAGED", "h,b->", veh, false)
        end
    end
end

-- ---------------------------------------------------------------- input

local open = false
local selected = 2 -- first row that is not a section

local function selectable(i: number): boolean
    return ROWS[i] ~= nil and ROWS[i].kind ~= "section"
end

local function move(step: number)
    local i = selected
    for _ = 1, #ROWS do
        i += step
        if i < 1 then
            i = #ROWS
        elseif i > #ROWS then
            i = 1
        end
        if selectable(i) then
            selected = i
            return
        end
    end
end

local function activate()
    local row = ROWS[selected]
    local id = row.id
    if id == nil then
        return
    end
    if row.kind == "toggle" then
        local next = not on[id]
        on[id] = if next then true else nil
        if not next then
            table.insert(pending_off, id)
        end
        save()
        toast(row.label .. (if next then ": on" else ": off"))
    else
        table.insert(pending_actions, id)
    end
end

-- Held keys repeat after a short wait, like a text field.
local held_dir = 0
local held_next = 0.0

local function direction(): number
    local up = vise.input.is_down("UP") or vise.input.pad_is_down("DPAD_UP")
    local down = vise.input.is_down("DOWN") or vise.input.pad_is_down("DPAD_DOWN")
    if up and not down then
        return -1
    elseif down and not up then
        return 1
    end
    return 0
end

local function read_input(now: number)
    local pad_open = vise.input.pad_is_down("RB") and vise.input.pad_just_pressed("DPAD_LEFT")
    if vise.input.just_pressed("F4") or pad_open then
        open = not open
        held_dir = 0
        return
    end
    if not open then
        return
    end
    if vise.input.just_pressed("BACKSPACE") or vise.input.pad_just_pressed("B") then
        open = false
        return
    end
    local dir = direction()
    if dir ~= 0 and dir ~= held_dir then
        move(dir)
        held_next = now + 0.35
    elseif dir ~= 0 and now >= held_next then
        move(dir)
        held_next = now + 0.08
    end
    held_dir = dir
    if vise.input.just_pressed("ENTER") or vise.input.just_pressed("SPACE") or vise.input.pad_just_pressed("A") then
        activate()
    end
end

-- Game controls switched off while the menu is open, so picking a row does
-- not also jump, shoot or open the phone. Hashes of the game's own actions.
local BLOCK: { number } = {
    0x4CF871D0, -- phone
    0x0F39B3D4, -- radar mode
    0x972F8D1E, -- character wheel
    0xAC4BD4F1, -- wheel menu
    0xD9D0E1C0, -- jump
    0x8FFC75D6, -- sprint
    0xCEFD9220, -- enter vehicle
    0x07CE1E61, -- attack
    0xF84FA74F, -- aim
    0xB2F377E8, -- melee
    0xE30CD707, -- reload
    0xDE794E3E, -- cover
    0xDB096B85, -- duck
    0x06052D11, -- dive
    0x7DCA9C75, -- talk
    0xB73BCA77, -- context
    0xF19BE385, -- context secondary
    0x9469BE68, -- draw weapon
    0xD0842EDF, -- next weapon
    0xF78D7337, -- previous weapon
    0xF6BB7378, 0x424BD2D2, -- interact
    0xFEFAB9B4, -- vehicle exit
    0x63A0D258, -- horn
    0x65D24C98, -- handbrake
    0x22E0F7E7, 0x9785CE13, -- radio
}

local function block_game()
    for _, hash in BLOCK do
        pcall(call, "PAD::DISABLE_CONTROL_ACTION", "i32,u32,b->", 0, hash, false)
    end
end

-- ---------------------------------------------------------------- tick

vise.on_tick(function(_dt: number)
    frame += 1
    local now = vise.time.clock()
    read_input(now)
    if open then
        block_game()
    end
    local ped = player_ped()
    if ped == nil then
        return
    end
    while #pending_off > 0 do
        undo(table.remove(pending_off, 1) :: string, ped)
    end
    while #pending_actions > 0 do
        run(table.remove(pending_actions, 1) :: string, ped)
    end
    keep(ped, now)
end)

if type(vise.on_unload) == "function" then
    pcall(vise.on_unload, function(_reason)
        local ped = player_ped()
        if ped ~= nil then
            for id, value in on do
                if value then
                    undo(id, ped)
                end
            end
        end
    end)
end

-- ---------------------------------------------------------------- drawing

-- The launcher's NullSQL theme.
local function hex(v: number, a: number?): { number }
    return {
        bit32.band(bit32.rshift(v, 16), 0xFF) / 255,
        bit32.band(bit32.rshift(v, 8), 0xFF) / 255,
        bit32.band(v, 0xFF) / 255,
        a or 1,
    }
end

local C = {
    bg = hex(0x080808, 0.94),
    surface = hex(0x111111),
    hover = hex(0x1d1d1d),
    border = hex(0x2c2c2c),
    border_strong = hex(0x6b3fa8),
    fg = hex(0xffffff),
    muted = hex(0xc2c2c2),
    subtle = hex(0x808080),
    accent = hex(0xa855f7),
    accent_soft = hex(0xa855f7, 0.14),
    knob_off = hex(0x808080),
}

local fonts: { [string]: number } = {}

local function font(weight: string, px: number): number?
    local key = weight .. ":" .. math.floor(px + 0.5)
    local id = fonts[key]
    if id == nil then
        local loaded = vise.ui.load_font("fonts/nullsql-archivo-" .. weight .. ".ttf", math.clamp(px, 6, 128))
        if loaded == nil then
            return nil
        end
        fonts[key] = loaded
        id = loaded
    end
    return id
end

local function rect(x: number, y: number, w: number, h: number, c: { number }, r: number?)
    vise.ui.draw_rect(x, y, w, h, c[1], c[2], c[3], c[4], r)
end

local function outline(x: number, y: number, w: number, h: number, c: { number }, r: number?, t: number?)
    vise.ui.draw_rect_outline(x, y, w, h, c[1], c[2], c[3], c[4], r, t)
end

local function text(x: number, y: number, s: string, c: { number }, f: number?)
    vise.ui.draw_text(x, y, s, c[1], c[2], c[3], c[4], f)
end

local function measure(s: string, f: number?): (number, number)
    return vise.ui.measure_text(s, f)
end

-- A switch like the launcher's: a rounded track with a round knob.
local function switch(x: number, y: number, u: number, state: boolean)
    local w, h = 38 * u, 20 * u
    if state then
        rect(x, y, w, h, C.accent, h / 2)
        rect(x + w - h + 3 * u, y + 3 * u, h - 6 * u, h - 6 * u, C.fg, (h - 6 * u) / 2)
    else
        rect(x, y, w, h, C.surface, h / 2)
        outline(x, y, w, h, C.border, h / 2, 1)
        rect(x + 3 * u, y + 3 * u, h - 6 * u, h - 6 * u, C.knob_off, (h - 6 * u) / 2)
    end
end

local function draw_toast(vw: number, vh: number, u: number)
    if toast_text == "" or vise.time.clock() > toast_until then
        return
    end
    local f = font("bold", 17 * u)
    local tw, th = measure(toast_text, f)
    local w, h = tw + 36 * u, th + 20 * u
    local x, y = (vw - w) / 2, vh - h - 90 * u
    rect(x, y, w, h, C.bg, 8 * u)
    outline(x, y, w, h, C.border_strong, 8 * u, 1)
    rect(x + 10 * u, y + h / 2 - 3 * u, 6 * u, 6 * u, C.accent, 3 * u)
    text(x + 24 * u, y + (h - th) / 2, toast_text, C.fg, f)
end

vise.ui.on_hud(function()
    local vw, vh = vise.ui.viewport_size()
    if vw <= 0 or vh <= 0 then
        return
    end
    local u = vh / 1080
    draw_toast(vw, vh, u)
    if not open then
        return
    end

    local title_f = font("bold", 26 * u)
    local row_f = font("regular", 17 * u)
    local small_f = font("regular", 13 * u)
    local section_f = font("bold", 12 * u)
    local chip_f = font("bold", 11 * u)

    local x, y, w = 48 * u, 96 * u, 430 * u
    local pad = 18 * u
    local head_h, section_h, row_h, foot_h = 86 * u, 30 * u, 42 * u, 72 * u

    local body_h = 0
    for _, row in ROWS do
        body_h += if row.kind == "section" then section_h else row_h
    end
    local h = head_h + body_h + 10 * u + foot_h

    -- Panel.
    rect(x, y, w, h, C.bg, 12 * u)
    outline(x, y, w, h, C.border, 12 * u, 1)

    -- Header: the name, a "MOD MENU" chip and a purple rule.
    local tw, th = measure("NullSQL", title_f)
    text(x + pad, y + 20 * u, "NullSQL", C.fg, title_f)
    local cw, ch = measure("MOD MENU", chip_f)
    local cx, cy = x + pad + tw + 12 * u, y + 20 * u + (th - ch - 8 * u) / 2
    rect(cx, cy, cw + 14 * u, ch + 8 * u, C.accent_soft, 5 * u)
    outline(cx, cy, cw + 14 * u, ch + 8 * u, C.border_strong, 5 * u, 1)
    text(cx + 7 * u, cy + 4 * u, "MOD MENU", C.accent, chip_f)
    text(x + pad, y + 20 * u + th + 4 * u, "VODKA · edited by NULLSQL", C.subtle, small_f)
    local ry = y + head_h - 2 * u
    if not vise.ui.draw_rect_gradient(x + pad, ry, w - 2 * pad, 2 * u, C.accent[1], C.accent[2], C.accent[3], 1,
        C.accent[1], C.accent[2], C.accent[3], 0, 0) then
        rect(x + pad, ry, w - 2 * pad, 2 * u, C.accent)
    end

    -- Rows.
    local yy = y + head_h + 6 * u
    for i, row in ROWS do
        if row.kind == "section" then
            local _, sh = measure(row.label, section_f)
            text(x + pad, yy + section_h - sh - 6 * u, row.label, C.subtle, section_f)
            yy += section_h
        else
            local active = i == selected
            if active then
                rect(x + 8 * u, yy + 2 * u, w - 16 * u, row_h - 4 * u, C.hover, 8 * u)
                outline(x + 8 * u, yy + 2 * u, w - 16 * u, row_h - 4 * u, C.border_strong, 8 * u, 1)
                rect(x + 8 * u, yy + 10 * u, 3 * u, row_h - 20 * u, C.accent, 1.5 * u)
            end
            local _, lh = measure(row.label, row_f)
            text(x + pad + 6 * u, yy + (row_h - lh) / 2, row.label, if active then C.fg else C.muted, row_f)
            if row.kind == "toggle" then
                switch(x + w - pad - 44 * u, yy + (row_h - 20 * u) / 2, u, on[row.id or ""] == true)
            else
                local word = "RUN"
                local kw, kh = measure(word, chip_f)
                local bx = x + w - pad - kw - 20 * u
                local by = yy + (row_h - kh - 10 * u) / 2
                rect(bx, by, kw + 14 * u, kh + 10 * u, if active then C.accent else C.surface, 6 * u)
                text(bx + 7 * u, by + 5 * u, word, if active then C.fg else C.muted, chip_f)
            end
            yy += row_h
        end
    end

    -- Footer: what the selected row does, then the keys.
    local fy = y + h - foot_h
    rect(x + pad, fy, w - 2 * pad, 1, C.border)
    local hint = ROWS[selected].hint or ""
    text(x + pad, fy + 12 * u, hint, C.muted, small_f)
    text(x + pad, fy + 40 * u, "↑↓ Move   Enter Switch   F4 Close", C.subtle, small_f)
end)

log("loaded; F4 or RB + D-pad left opens the menu")
