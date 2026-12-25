--!nonstrict
-- Menu NullSQL : options pour le mode histoire, aux couleurs du launcher.
--
-- F2 (ou RB + croix gauche) ouvre et ferme. A / E (ou LB / RB) changent de
-- catégorie, haut / bas choisissent, gauche / droite règlent, Entrée (ou A)
-- active. Les choix sont gardés entre deux sessions, sauf ceux du moment
-- (heure, météo, caméra libre, conduite auto...).
--
-- Chaque option est faite de fonctions du jeu, reposées tant qu'elle est
-- active et annulées une fois quand elle s'éteint.
--
-- Part of VODKA NullSQL (GPL-3.0). The credits of the projects it builds on
-- are in the licenses folder. Font: Archivo (SIL OFL 1.1).
--
-- Written without type annotations or compound assignments on purpose: the
-- same file then also runs in a plain Lua, which is how it is tested.

local NAME = "nullsql_menu"

local function log(message)
    vise.log(NAME .. ": " .. message)
end

if not vise.native.available() then
    log("natives are not available here; nothing to do")
    return
end

local floor, sqrt, abs = math.floor, math.sqrt, math.abs

local function clamp(v, lo, hi)
    if v < lo then
        return lo
    elseif v > hi then
        return hi
    end
    return v
end

-- A native that is refused is reported once, not every frame.
local refused = {}
local function native(name, signature, ...)
    local ok, a, b, c = pcall(vise.native.call, name, signature, ...)
    if ok then
        return a, b, c
    end
    if not refused[name] then
        refused[name] = true
        log(name .. " refused: " .. tostring(a))
    end
    return nil
end

-- ---------------------------------------------------------------- options

-- x, y of the map; z where it is known, else the ground is looked for.
local PLACES = {
    { "Ocean Beach", 2023.9, 337.8 },
    { "Marina de Vice Beach", 1356.7, -111.9 },
    { "Centre-ville", -649.1, -111.8 },
    { "Aéroport", -2860.3, -273.3 },
    { "Casino de Vice City", -173.1, 3108.8 },
    { "Golf Leaf Links", 577.8, 2486.7 },
    { "Port Gellhorn", -6604.8, 3593.3 },
    { "Circuit de Gellhorn", -6733.3, 2325.4 },
    { "Circuit Boone", -3097.1, -3362.1 },
    { "Stade d'Ambrosia", -2735.3, 4693.6 },
    { "Prison de Leonida", -5045.4, 1822.2 },
    { "Marina de Watson Bay", -4568.6, -3299.9 },
    { "Les Keys", -2275.6, -5709.0 },
    { "Mont Kalaga", -2868.0, 6081.0 },
    { "Barrage Dawson", -2877.7, 6824.3 },
}

local WEATHERS = {
    { "Du jeu" },
    { "Dégagé", "am_clear" },
    { "Ensoleillé", "am_sunny" },
    { "Nuageux", "am_clouds" },
    { "Couvert", "am_overcast" },
    { "Brume", "am_haze" },
    { "Brouillard", "am_fog" },
    { "Bruine", "am_drizzle" },
    { "Pluie", "am_rain" },
    { "Grosse pluie", "am_heavyrain" },
    { "Orage", "am_thunder_storm" },
    { "Ouragan", "am_hurricane" },
    { "Tempête de sable", "sandstorm" },
}

local function names(list)
    local out = {}
    for i, entry in ipairs(list) do
        out[i] = entry[1]
    end
    return out
end

-- kind: "toggle", "step" (left / right change it) or "action".
-- step: `texts` are shown, `values` used; the first is the default unless
-- `start` says otherwise. `now` marks what is not kept between sessions.
local PAGES = {
    { title = "Joueur", icon = "player", rows = {
        { kind = "toggle", id = "god", label = "Invincible", hint = "Rien ne peut te blesser." },
        { kind = "toggle", id = "regen", label = "Régénération rapide", hint = "Ta vie remonte vite toute seule." },
        { kind = "toggle", id = "stamina", label = "Endurance infinie", hint = "Cours, nage et grimpe sans te fatiguer." },
        { kind = "toggle", id = "breath", label = "Respiration illimitée", hint = "Reste sous l'eau aussi longtemps que tu veux." },
        { kind = "toggle", id = "ragdoll", label = "Ne tombe jamais", hint = "Tu restes debout quoi qu'il arrive." },
        { kind = "toggle", id = "invisible", label = "Invisible", hint = "Ton personnage ne se voit plus." },
        { kind = "step", id = "jump", label = "Super saut", hint = "La hauteur de tes sauts, sans dégâts à l'arrivée.",
            texts = { "Normal", "3 m", "6 m", "10 m", "20 m" }, values = { 0, 3, 6, 10, 20 } },
        { kind = "step", id = "run", label = "Vitesse de course", hint = "Marche, course et sprint plus rapides.",
            texts = { "Normale", "×1,25", "×1,5", "×2", "×3" }, values = { 1, 1.25, 1.5, 2, 3 } },
        { kind = "action", id = "heal", label = "Santé complète", hint = "Remet ta vie au maximum." },
    } },
    { title = "Police", icon = "star", rows = {
        { kind = "toggle", id = "wanted", label = "Jamais recherché", hint = "La police t'oublie aussitôt." },
        { kind = "toggle", id = "cops", label = "Police aveugle", hint = "Les policiers ne réagissent plus à toi." },
        { kind = "toggle", id = "everyone", label = "Ignoré de tous", hint = "Personne ne réagit à ce que tu fais." },
        { kind = "step", id = "stars", label = "Étoiles", hint = "Choisis ton indice de recherche.", live = true, now = true,
            texts = { "0", "1", "2", "3", "4", "5" }, values = { 0, 1, 2, 3, 4, 5 } },
        { kind = "action", id = "clear_wanted", label = "Effacer les étoiles", hint = "La recherche s'arrête tout de suite." },
    } },
    { title = "Armes", icon = "weapon", rows = {
        { kind = "toggle", id = "ammo", label = "Munitions infinies", hint = "Pas de rechargement, le chargeur reste plein." },
        { kind = "toggle", id = "explosive", label = "Balles explosives", hint = "Chaque balle explose à l'impact." },
        { kind = "toggle", id = "fire", label = "Balles incendiaires", hint = "Chaque balle met le feu." },
        { kind = "step", id = "damage", label = "Dégâts infligés", hint = "La force de tes armes et de tes coups.",
            texts = { "Normaux", "×2", "×5", "Un seul coup" }, values = { 1, 2, 5, 100 } },
    } },
    { title = "Véhicule", icon = "vehicle", rows = {
        { kind = "toggle", id = "car_god", label = "Indestructible", hint = "Le véhicule que tu conduis ne s'abîme plus." },
        { kind = "step", id = "power", label = "Puissance du moteur", hint = "Une accélération plus forte.",
            texts = { "Normale", "×1,5", "×2", "×3" }, values = { 0, 0.5, 1, 2 } },
        { kind = "step", id = "grip", label = "Adhérence", hint = "Colle le véhicule à la route dans les virages.",
            texts = { "Normale", "×1,5", "×2", "×3" }, values = { 1, 1.5, 2, 3 } },
        { kind = "toggle", id = "turbo", label = "Turbo", hint = "Maintiens Maj (ou L3) en conduisant." },
        { kind = "toggle", id = "hop", label = "Saut du véhicule", hint = "Appuie sur J (ou LB + A) en conduisant." },
        { kind = "toggle", id = "speedo", label = "Compteur de vitesse", hint = "Ta vitesse en bas à droite de l'écran." },
        { kind = "toggle", id = "drive", label = "Conduite auto", hint = "Conduit jusqu'au repère de la carte.", now = true },
        { kind = "action", id = "repair", label = "Réparer et laver", hint = "Remet à neuf le véhicule où tu es." },
        { kind = "action", id = "flip", label = "Remettre sur ses roues", hint = "Si ton véhicule est retourné ou coincé." },
    } },
    { title = "Téléportation", icon = "pin", rows = {
        { kind = "action", id = "go_waypoint", label = "Aller au repère", hint = "Place d'abord un repère sur la carte." },
        { kind = "step", id = "place", label = "Lieu", hint = "Choisis avec gauche et droite, puis Entrée.", run = true, now = true,
            texts = names(PLACES) },
        { kind = "action", id = "go_back", label = "Revenir en arrière", hint = "Retourne où tu étais avant de te téléporter." },
        { kind = "action", id = "save_spot", label = "Enregistrer ma position", hint = "Garde cet endroit pour y revenir." },
        { kind = "action", id = "go_spot", label = "Aller à ma position", hint = "Retourne à l'endroit que tu as enregistré." },
    } },
    { title = "Monde", icon = "world", rows = {
        { kind = "step", id = "hour", label = "Heure", hint = "L'heure qu'il est dans le jeu.", live = true, now = true, wrap = true,
            texts = {}, values = {} },
        { kind = "toggle", id = "clock", label = "Arrêter le temps", hint = "L'heure ne bouge plus.", now = true },
        { kind = "step", id = "weather", label = "Météo", hint = "Reste jusqu'à ce que tu remettes « Du jeu ».", now = true,
            texts = names(WEATHERS) },
        { kind = "step", id = "speed", label = "Vitesse du jeu", hint = "Le ralenti, pour toi et pour tout le monde.", now = true,
            texts = { "Normale", "×0,75", "×0,5", "×0,25" }, values = { 1, 0.75, 0.5, 0.25 } },
        { kind = "step", id = "traffic", label = "Circulation", hint = "Le nombre de voitures sur les routes.",
            texts = { "Aucune", "Faible", "Normale", "Forte", "Folle" }, values = { 0, 0.4, 1, 1.6, 2.5 }, start = 3 },
        { kind = "step", id = "peds", label = "Piétons", hint = "Le nombre de gens dans les rues.",
            texts = { "Aucun", "Peu", "Normal", "Beaucoup", "Foule" }, values = { 0, 0.4, 1, 1.6, 2.5 }, start = 3 },
    } },
    { title = "Caméra", icon = "camera", rows = {
        { kind = "toggle", id = "freecam", label = "Caméra libre", hint = "Z Q S D et la souris, Espace et Ctrl, Maj.", now = true },
        { kind = "step", id = "cam_speed", label = "Vitesse de vol", hint = "Maintiens Maj pour aller quatre fois plus vite.",
            texts = { "Lente", "Normale", "Rapide", "Très rapide" }, values = { 3, 10, 30, 80 }, start = 2 },
        { kind = "step", id = "cam_fov", label = "Zoom", hint = "L'angle de vue de la caméra libre.",
            texts = { "Large", "Normal", "Proche", "Très proche" }, values = { 80, 55, 32, 16 }, start = 2 },
        { kind = "action", id = "go_camera", label = "Me placer à la caméra", hint = "Téléporte ton personnage où est la caméra." },
    } },
}

local on = {} -- toggles: id -> true
local at = {} -- steps: id -> index
local ROW = {} -- id -> row

do
    for hour = 0, 23 do
        PAGES[6].rows[1].texts[hour + 1] = string.format("%02d h", hour)
        PAGES[6].rows[1].values[hour + 1] = hour
    end
    local saved_on, saved_at = vise.storage.get("on"), vise.storage.get("at")
    for _, page in ipairs(PAGES) do
        for _, row in ipairs(page.rows) do
            ROW[row.id] = row
            if row.kind == "toggle" then
                if not row.now and type(saved_on) == "table" and saved_on[row.id] == true then
                    on[row.id] = true
                end
            elseif row.kind == "step" then
                at[row.id] = row.start or 1
                local i = type(saved_at) == "table" and saved_at[row.id]
                if not row.now and type(i) == "number" and row.texts[i] ~= nil then
                    at[row.id] = i
                end
            end
        end
    end
end

local function chosen(id)
    return ROW[id].values[at[id]]
end

local function changed(id)
    return at[id] ~= (ROW[id].start or 1)
end

local function save()
    local toggles, steps = {}, {}
    for id, row in pairs(ROW) do
        if not row.now then
            if row.kind == "toggle" and on[id] then
                toggles[id] = true
            elseif row.kind == "step" and changed(id) then
                steps[id] = at[id]
            end
        end
    end
    vise.storage.set("on", toggles)
    vise.storage.set("at", steps)
end

local toast_text = ""
local toast_until = 0

local function toast(text)
    toast_text = text
    toast_until = vise.time.clock() + 2.5
end

-- ---------------------------------------------------------------- the game

local function player_ped()
    local ped = native("PLAYER::PLAYER_PED_ID", "->h")
    if ped ~= nil and vise.native.handle_valid(ped) then
        return ped
    end
    return nil
end

local function exists(entity)
    return entity ~= nil and vise.native.handle_valid(entity) and native("ENTITY::DOES_ENTITY_EXIST", "h->b", entity) == true
end

local function vehicle_of(ped)
    local veh = native("PED::GET_VEHICLE_PED_IS_USING", "h,b->h", ped, false)
    if exists(veh) then
        return veh
    end
    return nil
end

local function driven_by(ped)
    local veh = vehicle_of(ped)
    if veh == nil then
        return nil
    end
    local driver = native("VEHICLE::GET_PED_IN_VEHICLE_SEAT", "h,i32->h", veh, -1)
    if driver ~= nil and vise.native.handle_valid(driver) and driver ~= ped then
        return nil
    end
    return veh
end

local function health(ped)
    local hp = native("ENTITY::GET_ENTITY_HEALTH", "h->i32", ped)
    local max = native("ENTITY::GET_ENTITY_MAX_HEALTH", "h,b->i32", ped, false)
    if type(hp) == "number" and type(max) == "number" and max > 0 then
        return hp, max
    end
    return nil, nil
end

local function set_health(ped, hp)
    native("ENTITY::SET_ENTITY_HEALTH", "h,i32,u64,u64,b,b->", ped, floor(hp),
        "0x0000000000000000", "0x0000000000000000", false, false)
end

local function coords(entity)
    return native("ENTITY::GET_ENTITY_COORDS", "h,b->v3", entity, true)
end

-- World space, metres a second.
local function speed_vector(entity)
    local x, y, z = native("ENTITY::GET_ENTITY_SPEED_VECTOR", "h,b->v3", entity, false)
    return x or 0, y or 0, z or 0
end

local function set_velocity(entity, x, y, z)
    native("ENTITY::SET_ENTITY_VELOCITY", "h,v3->", entity, x, y, z)
end

local function push(entity, x, y, z, relative)
    native("ENTITY::APPLY_FORCE_TO_ENTITY", "h,i32,v3,v3,i32,b,b,b,b,b->",
        entity, 1, x, y, z, 0, 0, 0, 0, relative, true, true, false, true)
end

local function is(name, entity)
    return native(name, "h->b", entity) == true
end

local function freeze(entity, state)
    native("ENTITY::FREEZE_ENTITY_POSITION", "h,b->", entity, state)
end

local function put(entity, x, y, z)
    native("ENTITY::SET_ENTITY_COORDS_NO_OFFSET", "h,v3,b,b,b,f32->", entity, x, y, z, false, false, false, 0)
end

-- The highest solid surface under `from`; nil where nothing is loaded.
local function ground(x, y, from)
    local z, normal = buffer.create(16), buffer.create(16)
    if native("MISC::GET_GROUND_Z_AND_NORMAL_FOR_3D_COORD", "v3,buf,buf->b", x, y, from, z, normal) == true then
        local found = buffer.readf32(z, 0)
        if found == found and found > -250 and found < 2500 then
            return found
        end
    end
    return nil
end

local function water(x, y, from)
    local out = buffer.create(16)
    if native("WATER::GET_WATER_HEIGHT_NO_WAVES", "v3,buf->b", x, y, from, out) == true then
        local found = buffer.readf32(out, 0)
        if found == found and found > -20 and found < 300 then
            return found
        end
    end
    return nil
end

-- Can't be hurt and stays up for a jump or a landing; what the options hold
-- by themselves stays.
local shielded = false
local function shield(ped, state)
    if state then
        native("ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", ped, true)
        native("PED::SET_PED_CAN_RAGDOLL", "h,b->", ped, false)
    elseif shielded then
        if not on.god then
            native("ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", ped, false)
        end
        if not on.ragdoll then
            native("PED::SET_PED_CAN_RAGDOLL", "h,b->", ped, true)
        end
    end
    shielded = state
end

-- ---- super jump -----------------------------------------------------------
-- The jump is the game's own. Its take-off speed is set to what reaches the
-- height, then the flight is pushed to follow normal gravity, as the game
-- pulls a jumping player down much harder. Method and gains measured in game
-- by Kerosene.
local GRAVITY = 9.81
local jump = nil

local function jump_tick(ped, now, dt)
    local height = chosen("jump")
    if jump == nil then
        if height > 0 and is("PED::IS_PED_JUMPING", ped) and is("PED::IS_PED_ON_FOOT", ped) then
            jump = { air = 0, up = sqrt(2 * GRAVITY * height), hx = 0, hy = 0, ix = 0, iy = 0, iz = 0, began = now, blocked = 0 }
            jump.x, jump.y = coords(ped)
            shield(ped, true)
        end
        return
    end
    local j = jump
    if not is("PED::IS_PED_ON_FOOT", ped) or now - j.began > 15 then
        shield(ped, false)
        jump = nil
        return
    end
    shield(ped, true)
    local air = is("ENTITY::IS_ENTITY_IN_AIR", ped) or is("PED::IS_PED_FALLING", ped)
    if not air then
        if j.air > 0 then
            -- Back on the ground: covered one more second.
            j.landed = j.landed or now
            if now - j.landed > 1 or is("PED::IS_PED_JUMPING", ped) and now - j.landed > 0.3 then
                shield(ped, false)
                jump = nil
            end
        elseif not is("PED::IS_PED_JUMPING", ped) then
            shield(ped, false)
            jump = nil
        end
        return
    end
    if j.landed ~= nil then
        return
    end
    j.air = j.air + dt
    local vx, vy, vz = speed_vector(ped)
    if j.air <= 0.12 or not j.lifted then
        if vz < j.up then
            set_velocity(ped, vx, vy, j.up)
        end
        if vx * vx + vy * vy > j.hx * j.hx + j.hy * j.hy then
            j.hx, j.hy = vx, vy
        end
        if j.air > 0.12 then
            j.lifted = true
            j.flight = 0
        end
        return
    end
    j.flight = j.flight + dt
    local x, y, z = coords(ped)
    if x == nil then
        return
    end
    -- Against a wall the push along the ground stops, so the game can climb.
    local want = sqrt(j.hx * j.hx + j.hy * j.hy)
    if j.x ~= nil and want > 0.5 then
        local moved = sqrt((x - j.x) ^ 2 + (y - j.y) ^ 2)
        j.blocked = (moved < want * dt / 3) and j.blocked + 1 or 0
        if j.blocked >= 6 then
            j.hx, j.hy, j.free = 0, 0, true
        end
    end
    j.x, j.y = x, y
    -- The reading flips every other frame: two are averaged.
    local mx, my, mz = vx, vy, vz
    if j.px ~= nil then
        mx, my, mz = (vx + j.px) / 2, (vy + j.py) / 2, (vz + j.pz) / 2
    end
    j.px, j.py, j.pz = vx, vy, vz
    if vz < -15 then
        -- A long fall is slowed for the last metres.
        local under = ground(x, y, z + 1)
        if under ~= nil and z - under < math.max(4, -vz * 0.25) then
            set_velocity(ped, vx, vy, -12)
        end
        return
    end
    local ex, ey, ez = j.hx - mx, j.hy - my, j.up - GRAVITY * j.flight - mz
    if j.free or want <= 0.5 then
        ex, ey = 0, 0
    end
    j.ix, j.iy, j.iz = clamp(j.ix + ex * dt, -20, 20), clamp(j.iy + ey * dt, -20, 20), clamp(j.iz + ez * dt, -20, 20)
    push(ped, clamp(0.8 * ex + 4 * j.ix, -20, 20), clamp(0.8 * ey + 4 * j.iy, -20, 20),
        clamp(0.8 * ez + 2 * j.iz, -20, 20), false)
end

-- ---- run speed ------------------------------------------------------------
-- The animation sets the speed on foot, so a push of about one unit for
-- 0.8 m/s is held on the ground while you move (measured by Kerosene). None in
-- the air, where it would add up frame after frame.
local run = { sum = 0, ramp = 0, ground = 0, pushed = -9 }

local function run_tick(ped, now, dt)
    local mult = chosen("run")
    if mult <= 1 then
        return
    end
    native("PED::SET_PED_MOVE_RATE_OVERRIDE", "h,f32->", ped, math.min(mult, 1.15))
    local vx, vy, vz = speed_vector(ped)
    local speed = sqrt(vx * vx + vy * vy)
    local air = is("ENTITY::IS_ENTITY_IN_AIR", ped) or is("PED::IS_PED_FALLING", ped) or is("PED::IS_PED_JUMPING", ped)
    local base = 0
    if not air and is("PED::IS_PED_ON_FOOT", ped) and not is("PED::IS_PED_RAGDOLL", ped) and not is("PED::IS_PED_SWIMMING", ped)
        and not is("PED::IS_PED_CLIMBING", ped) and not is("PED::IS_PED_VAULTING", ped) then
        if is("TASK::IS_PED_SPRINTING", ped) then
            base = 7
        elseif is("TASK::IS_PED_RUNNING", ped) then
            base = 4.5
        elseif is("TASK::IS_PED_WALKING", ped) then
            base = 1.6
        end
    end
    if base == 0 or speed < base / 2 then
        run.sum, run.ramp = 0, 0
        if air and jump == nil and now - run.pushed < 0.6 and speed > run.ground + 0.5 then
            local k = run.ground / speed
            set_velocity(ped, vx * k, vy * k, vz)
        elseif not air then
            run.ground = speed
        end
        return
    end
    local target = base * mult
    run.ground = math.min(speed, target)
    local feed = (target - base) / 0.8
    run.sum = clamp(run.sum + 2.5 * (target - speed) * dt / 0.8, -feed, 40)
    run.ramp = math.min(1, run.ramp + dt / 0.3)
    local force = clamp((feed + run.sum) * run.ramp, 0, 40)
    local fx, fy = native("ENTITY::GET_ENTITY_FORWARD_VECTOR", "h->v3", ped)
    if force > 0 and fx ~= nil then
        push(ped, (vx * fy - vy * fx) / speed * force, (vx * fx + vy * fy) / speed * force, 0, true)
        run.pushed = now
    end
end

-- ---- vehicle --------------------------------------------------------------
local speed_ms = nil -- shown by the speedometer; nil on foot
local hop_at = 0
local last_vehicle = nil -- made indestructible
local tuned_vehicle = nil -- given more power

local function lift_vehicle(veh, dv, along)
    native("ENTITY::APPLY_FORCE_TO_ENTITY_CENTER_OF_MASS", "h,i32,v3,b,b,b,b->", veh, 1, 0, 0, dv, false, along, true, false)
end

local function vehicle_tick(ped, now, dt, menu_open)
    speed_ms = nil
    if not (on.speedo or on.turbo or on.hop or changed("grip") or changed("power")) then
        return
    end
    local veh = driven_by(ped)
    if veh == nil then
        return
    end
    local speed = native("ENTITY::GET_ENTITY_SPEED", "h->f32", veh) or 0
    speed_ms = speed
    if changed("power") then
        tuned_vehicle = veh
        native("VEHICLE::SET_VEHICLE_CHEAT_POWER_INCREASE", "h,f32->", veh, chosen("power"))
    end
    if on.turbo and not menu_open and (vise.input.is_down("SHIFT") or vise.input.pad_is_down("LS")) and speed < 95 then
        local fx, fy, fz = native("ENTITY::GET_ENTITY_FORWARD_VECTOR", "h->v3", veh)
        local vx, vy, vz = speed_vector(veh)
        if fx ~= nil then
            local dv = 28 * dt
            set_velocity(veh, vx + fx * dv, vy + fy * dv, vz + fz * dv)
        end
    end
    local grip = chosen("grip")
    local wants_hop = on.hop and not menu_open and now >= hop_at and (vise.input.just_pressed("J")
        or vise.input.pad_is_down("LB") and vise.input.pad_just_pressed("A"))
    if grip <= 1 and not wants_hop then
        return
    end
    if is("ENTITY::IS_ENTITY_IN_AIR", veh) or is("ENTITY::IS_ENTITY_IN_WATER", veh) then
        return
    end
    if wants_hop then
        hop_at = now + 1
        lift_vehicle(veh, sqrt(2 * GRAVITY * 3), false)
    elseif speed > 1 and (native("ENTITY::GET_ENTITY_UPRIGHT_VALUE", "h->f32", veh) or 0) > 0.35 then
        -- Like heavier gravity that builds with speed, full from 20 m/s.
        local k = math.min(1, speed / 20)
        lift_vehicle(veh, -(grip - 1) * GRAVITY * k * k * dt, true)
    end
end

-- ---- drives itself --------------------------------------------------------
local drive = nil

local function waypoint()
    if native("MAP::IS_WAYPOINT_ACTIVE", "->b") ~= true then
        return nil
    end
    return native("MAP::_GET_WAYPOINT_COORDS", "->v3")
end

local function drive_stop(ped, why)
    if drive ~= nil and ped ~= nil then
        native("TASK::CLEAR_PED_TASKS", "h,b->", ped, true)
    end
    drive = nil
    on.drive = nil
    if why ~= nil then
        toast(why)
    end
end

local function drive_tick(ped, now)
    if not on.drive then
        return
    end
    if drive ~= nil and now < drive.next then
        return
    end
    local veh = driven_by(ped)
    if veh == nil then
        drive_stop(drive ~= nil and ped or nil, "Conduite auto : prends d'abord le volant")
        return
    end
    local wx, wy, wz = waypoint()
    if wx == nil then
        drive_stop(ped, drive ~= nil and "Tu es arrivé" or "Conduite auto : place un repère sur la carte")
        return
    end
    local x, y = coords(veh)
    if x == nil then
        return
    end
    local left = sqrt((wx - x) ^ 2 + (wy - y) ^ 2)
    if left < 22 then
        drive_stop(ped, "Tu es arrivé")
        return
    end
    if drive == nil or abs(drive.x - wx) + abs(drive.y - wy) > 25 then
        -- The game's cruise task along the GPS route, going round traffic.
        local flags = 786468 + 67108864
        native("TASK::TASK_VEHICLE_DRIVE_WANDER", "h,h,f32,u32,b->", ped, veh, 25, flags, true)
        native("TASK::SET_DRIVE_TASK_DRIVING_STYLE", "h,u32->", ped, flags)
        native("TASK::SET_DRIVE_TASK_CRUISE_SPEED", "h,f32->", ped, 25)
        drive = { x = wx, y = wy, best = left }
        toast("Conduite auto vers le repère")
    end
    drive.best = math.min(drive.best, left)
    if not drive.direct and drive.best < 80 and left > drive.best + 40 then
        -- Past the end of the route: straight to the point instead.
        drive.direct = true
        native("TASK::_TASK_VEHICLE_DRIVE_TO_COORD_2", "h,v3,f32,i32,i32,f32,f32->", veh, wx, wy, wz, 11, 0, 1065091, 5, 8)
    end
    if left < 80 and not drive.slow then
        drive.slow = true
        native("TASK::SET_DRIVE_TASK_CRUISE_SPEED", "h,f32->", ped, 11)
    end
    drive.next = now + 0.25
end

-- ---- free camera ----------------------------------------------------------
local cam = nil

local function gameplay_rotation()
    -- Radians.
    return native("CAMERA::GET_GAMEPLAY_CAM_ROT", "i32->v3", 2)
end

local function camera_off(ped)
    if cam == nil then
        return
    end
    native("CAMERA::RENDER_SCRIPT_CAMS", "b,b,i32,b,b,i32->", false, true, 250, true, false, 0)
    native("CAMERA::SET_CAM_ACTIVE", "i32,b->", cam.id, false)
    native("CAMERA::DESTROY_CAM", "i32,b->", cam.id, false)
    native("STREAMING::CLEAR_FOCUS", "->")
    if ped ~= nil then
        freeze(cam.frozen or ped, false)
    end
    cam = nil
end

local function camera_tick(ped, dt)
    if not on.freecam then
        return
    end
    if cam == nil then
        local x, y, z = native("CAMERA::GET_GAMEPLAY_CAM_COORD", "->v3")
        local pitch, _, yaw = gameplay_rotation()
        if x == nil or pitch == nil then
            on.freecam = nil
            toast("La caméra libre n'est pas disponible ici")
            return
        end
        local id = native("CAMERA::CREATE_CAMERA_WITH_PARAMS", "u32,v3,v3,f32,b,i32->i32",
            vise.joaat("DEFAULT_SCRIPTED_CAMERA"), x, y, z, pitch, 0, yaw, chosen("cam_fov"), true, 2)
        if id == nil or id == 0 then
            on.freecam = nil
            toast("La caméra libre n'est pas disponible ici")
            return
        end
        cam = { id = id, x = x, y = y, z = z, pitch = pitch, yaw = yaw, vx = 0, vy = 0, vz = 0, fov = chosen("cam_fov"),
            frozen = vehicle_of(ped) or ped }
        native("CAMERA::SET_CAM_ACTIVE", "i32,b->", id, true)
        native("CAMERA::RENDER_SCRIPT_CAMS", "b,b,i32,b,b,i32->", true, true, 250, true, false, 0)
        freeze(cam.frozen, true)
    end
    -- The game's own camera keeps turning with the mouse or the stick: follow
    -- how much it turned.
    local pitch, _, yaw = gameplay_rotation()
    if pitch ~= nil then
        if cam.last_yaw ~= nil then
            local turn = yaw - cam.last_yaw
            if turn > math.pi then
                turn = turn - 2 * math.pi
            elseif turn < -math.pi then
                turn = turn + 2 * math.pi
            end
            cam.yaw = cam.yaw + turn
            cam.pitch = clamp(cam.pitch + pitch - cam.last_pitch, -1.55, 1.55)
        end
        cam.last_yaw, cam.last_pitch = yaw, pitch
    end
    local key, pad = vise.input.is_down, vise.input.pad_axis
    local forward, side, up = 0, 0, 0
    if key("Z") or key("W") then forward = forward + 1 end
    if key("S") then forward = forward - 1 end
    if key("D") then side = side + 1 end
    if key("Q") then side = side - 1 end
    if key("SPACE") then up = up + 1 end
    if key("CTRL") then up = up - 1 end
    local lx, ly = pad("LX") or 0, pad("LY") or 0
    if abs(lx) > 0.18 then side = side + lx end
    if abs(ly) > 0.18 then forward = forward + ly end
    up = up + (pad("RT") or 0) - (pad("LT") or 0)
    local speed = chosen("cam_speed")
    if key("SHIFT") or vise.input.pad_is_down("LS") then
        speed = speed * 4
    end
    local cp, sp, cy, sy = math.cos(cam.pitch), math.sin(cam.pitch), math.cos(cam.yaw), math.sin(cam.yaw)
    forward, side, up = clamp(forward, -1, 1) * speed, clamp(side, -1, 1) * speed, clamp(up, -1, 1) * speed
    local ease = 1 - math.exp(-10 * dt)
    cam.vx = cam.vx + (-sy * cp * forward + cy * side - cam.vx) * ease
    cam.vy = cam.vy + (cy * cp * forward + sy * side - cam.vy) * ease
    cam.vz = cam.vz + (sp * forward + up - cam.vz) * ease
    cam.fov = cam.fov + (chosen("cam_fov") - cam.fov) * ease
    cam.x, cam.y, cam.z = cam.x + cam.vx * dt, cam.y + cam.vy * dt, cam.z + cam.vz * dt
    native("CAMERA::SET_CAM_COORD", "i32,v3,b->", cam.id, cam.x, cam.y, cam.z, false)
    native("CAMERA::SET_CAM_ROT", "i32,v3,i32,b->", cam.id, cam.pitch, 0, cam.yaw, 2, false)
    native("CAMERA::SET_CAM_FOV", "i32,f32->", cam.id, cam.fov)
    native("STREAMING::SET_FOCUS_POS_AND_VEL", "v3,v3->", cam.x, cam.y, cam.z, cam.vx, cam.vy, cam.vz)
end

-- ---- teleport -------------------------------------------------------------
-- You are held over the spot while the game loads the ground there: low first,
-- then at other heights, as the ground only loads around you. If it never
-- comes, you are put back where you were.
local HOLDS = { { 40, 1.4 }, { 140, 0.7 }, { 8, 0.7 }, { 280, 0.6 }, { 450, 0.6 }, { 650, 0.6 }, { 850, 0.6 } }
local warp = nil
local before = nil -- where the last teleport left from
local watch = nil -- the landing, looked after for a moment

local function warp_to(ped, x, y, z, label)
    if warp ~= nil then
        toast("Téléportation déjà en cours")
        return
    end
    if native("STREAMING::IS_PLAYER_SWITCH_IN_PROGRESS", "->b") == true then
        toast("Attends la fin du changement de personnage")
        return
    end
    if on.freecam then
        on.freecam = nil
        camera_off(ped)
    end
    if on.drive then
        drive_stop(ped)
    end
    local veh = driven_by(ped)
    local body = veh or ped
    if veh == nil and vehicle_of(ped) ~= nil then
        toast("Descends d'abord du véhicule")
        return
    end
    local hx, hy, hz = coords(body)
    if hx == nil then
        return
    end
    local now = vise.time.clock()
    warp = { body = body, vehicle = veh ~= nil, x = x, y = y, z = z, label = label, began = now, step = 1, since = now,
        home = { hx, hy, hz } }
    toast("Téléportation...")
end

local function warp_end(ped, x, y, z, message)
    local w = warp
    put(w.body, x, y, z)
    freeze(w.body, false)
    set_velocity(w.body, 0, 0, 0)
    if w.vehicle then
        native("VEHICLE::SET_VEHICLE_ON_GROUND_PROPERLY", "h,b,i32,b->b", w.body, true, 0, true)
    end
    warp = nil
    shield(ped, true)
    watch = { body = w.body, x = x, y = y, z = z, untill = vise.time.clock() + 2.5, saves = 0 }
    toast(message)
end

local function warp_tick(ped, now)
    if watch ~= nil then
        local x, _, z = coords(watch.body)
        if x == nil or now > watch.untill then
            watch = nil
            if jump == nil then
                shield(ped, false)
            end
        elseif z < watch.z - 4 and watch.saves < 3 and not is("ENTITY::IS_ENTITY_IN_WATER", watch.body) then
            -- Sank through ground that was still loading.
            watch.saves = watch.saves + 1
            put(watch.body, watch.x, watch.y, watch.z + 0.5)
            set_velocity(watch.body, 0, 0, 0)
        end
    end
    local w = warp
    if w == nil then
        return
    end
    if not exists(w.body) then
        warp = nil
        return
    end
    freeze(w.body, true)
    local lift = w.vehicle and 1.2 or 1
    if w.z ~= nil then
        -- An exact spot: held there until it has loaded.
        put(w.body, w.x, w.y, w.z)
        native("STREAMING::REQUEST_COLLISION_AT_COORD", "v3->", w.x, w.y, w.z)
        local loaded = native("ENTITY::HAS_COLLISION_LOADED_AROUND_POSITION", "v3->b", w.x, w.y, w.z) == true
        if now - w.began > (loaded and 0.4 or 4) then
            before = w.home
            warp_end(ped, w.x, w.y, w.z, w.label)
        end
        return
    end
    if w.ground == nil then
        local hold = HOLDS[w.step]
        put(w.body, w.x, w.y, hold[1])
        native("STREAMING::REQUEST_COLLISION_AT_COORD", "v3->", w.x, w.y, hold[1])
        w.ground = ground(w.x, w.y, 1000)
        w.same = now
        w.found = now
        if w.ground == nil and now - w.since > hold[2] then
            w.step = w.step % #HOLDS + 1
            w.since = now
        end
        if w.ground == nil and now - w.began > 10 then
            local sea = water(w.x, w.y, 30)
            if sea ~= nil then
                before = w.home
                warp_end(ped, w.x, w.y, sea + lift, w.label)
            else
                warp_end(ped, w.home[1], w.home[2], w.home[3], "Rien à cet endroit : retour au départ")
            end
        end
        return
    end
    -- More detail can still load: wait until the answer stays the same.
    put(w.body, w.x, w.y, w.ground + lift)
    native("STREAMING::REQUEST_COLLISION_AT_COORD", "v3->", w.x, w.y, w.ground)
    local again = ground(w.x, w.y, 1000)
    if again ~= nil and abs(again - w.ground) > 0.3 then
        w.ground = again
        w.same = now
    end
    local loaded = native("ENTITY::HAS_COLLISION_LOADED_AROUND_POSITION", "v3->b", w.x, w.y, w.ground) == true
    if now - w.same > 0.25 and (loaded or now - w.found > 1.5) then
        local z = w.ground
        local sea = water(w.x, w.y, math.max(z, 0) + 3)
        if sea ~= nil and sea > z + 0.3 and sea < z + 80 then
            z = sea
        elseif z < -0.5 then
            z = 0
        end
        before = w.home
        warp_end(ped, w.x, w.y, z + lift, w.label)
    end
end

-- ---- world ----------------------------------------------------------------
local game_weather = nil -- what the game had before one was picked

local function set_weather(id)
    if id ~= nil then
        if game_weather == nil then
            game_weather = native("MISC::GET_NEXT_WEATHER_TYPE_HASH_NAME", "->u32")
        end
        native("MISC::SET_WEATHER_TYPE", "u32,b,b,b,f32,b,b->", vise.joaat(id), true, true, false, 0, false, false)
        native("MISC::_SET_WEATHER_TYPE_FROZEN", "b->", true)
        return
    end
    native("MISC::_SET_WEATHER_TYPE_FROZEN", "b->", false)
    native("MISC::CLEAR_OVERRIDE_WEATHER", "->")
    native("MISC::CLEAR_WEATHER_TYPE_PERSIST", "->")
    if game_weather ~= nil and game_weather ~= 0 then
        -- Not persistent: the game's own cycle starts again from it.
        native("MISC::SET_WEATHER_TYPE", "u32,b,b,b,f32,b,b->", game_weather, true, false, false, 0, false, false)
    end
    game_weather = nil
end

local function crowd()
    local cars, people = chosen("traffic"), chosen("peds")
    if cars ~= 1 then
        native("VEHICLE::SET_VEHICLE_DENSITY_MULTIPLIER_THIS_FRAME", "f32->", cars)
        native("VEHICLE::SET_RANDOM_VEHICLE_DENSITY_MULTIPLIER_THIS_FRAME", "f32->", cars)
        native("VEHICLE::SET_PARKED_VEHICLE_DENSITY_MULTIPLIER_THIS_FRAME", "f32->", cars)
    end
    if people ~= 1 then
        native("PED::SET_PED_DENSITY_MULTIPLIER_THIS_FRAME", "f32->", people)
        native("PED::SET_SCENARIO_PED_DENSITY_MULTIPLIER_THIS_FRAME", "f32->", math.min(people, 1))
    end
end

local function traffic_cap()
    native("VEHICLE::_SET_VEHICLE_DENSITY_MULTIPLIER_CAP", "f32->", math.max(1, chosen("traffic")))
end

local function damage(ped)
    for kind = 0, 18 do
        native("PED::_SET_DAMAGE_MODIFIER_FOR_DAMAGE_TYPE", "h,i32,f32->", ped, kind, chosen("damage"))
    end
end

-- ---- options --------------------------------------------------------------

-- An option was switched off, or a step went back to its default.
local function undo(id, ped)
    if id == "god" then
        native("ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", ped, false)
    elseif id == "ragdoll" then
        native("PED::SET_PED_CAN_RAGDOLL", "h,b->", ped, true)
    elseif id == "breath" then
        native("PED::SET_PED_MAX_TIME_UNDERWATER", "h,f32->", ped, 10)
    elseif id == "invisible" then
        native("ENTITY::SET_ENTITY_VISIBLE", "h,b->", ped, true)
    elseif id == "run" then
        native("PED::SET_PED_MOVE_RATE_OVERRIDE", "h,f32->", ped, 1)
    elseif id == "cops" then
        native("PLAYER::SET_POLICE_IGNORE_PLAYER", "h,b->", ped, false)
    elseif id == "everyone" then
        native("PLAYER::SET_EVERYONE_IGNORE_PLAYER", "h,b->", ped, false)
    elseif id == "ammo" then
        native("WEAPON::_SET_PED_INFINITE_AMMO_CLIP", "h,b->", ped, false)
        native("WEAPON::_SET_PED_INFINITE_AMMO_ALL", "h,b->", ped, false)
    elseif id == "explosive" then
        native("PLAYER::_SET_EXPLOSIVE_AMMO_CHEAT", "u32,b->", 0, false)
    elseif id == "fire" then
        native("PLAYER::_SET_FORCE_PLAYER_CHEAT_FLAG", "u32,b->", 0, false)
    elseif id == "damage" then
        damage(ped)
    elseif id == "car_god" then
        if exists(last_vehicle) then
            native("ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", last_vehicle, false)
            native("ENTITY::SET_ENTITY_CAN_BE_DAMAGED", "h,b->", last_vehicle, true)
        end
        last_vehicle = nil
    elseif id == "power" then
        if exists(tuned_vehicle) then
            native("VEHICLE::SET_VEHICLE_CHEAT_POWER_INCREASE", "h,f32->", tuned_vehicle, 0)
        end
        tuned_vehicle = nil
    elseif id == "drive" then
        drive_stop(ped)
    elseif id == "clock" then
        native("CLOCK::PAUSE_CLOCK", "b->", false)
    elseif id == "weather" then
        set_weather(nil)
    elseif id == "speed" then
        native("MISC::SET_TIME_SCALE", "f32->", 1)
    elseif id == "traffic" then
        traffic_cap()
    elseif id == "freecam" then
        camera_off(ped)
    end
end

-- A step was changed to something other than its default.
local function apply(id, ped)
    if id == "stars" then
        if on.wanted then
            toast("Éteins d'abord « Jamais recherché »")
            return
        end
        native("PLAYER::SET_PLAYER_WANTED_LEVEL", "h,i32->", ped, chosen("stars"))
    elseif id == "hour" then
        native("CLOCK::SET_CLOCK_TIME", "i32,i32,i32,b->", chosen("hour"), 0, 0, false)
    elseif id == "weather" then
        set_weather(WEATHERS[at.weather][2])
    elseif id == "speed" then
        native("MISC::SET_TIME_SCALE", "f32->", chosen("speed"))
    elseif id == "traffic" then
        traffic_cap()
    end
end

local function act(id, ped)
    if id == "heal" then
        local _, max = health(ped)
        if max ~= nil then
            set_health(ped, max)
            toast("Vie remise au maximum")
        end
    elseif id == "clear_wanted" then
        native("PLAYER::CLEAR_PLAYER_WANTED_LEVEL", "h->", ped)
        toast("Étoiles effacées")
    elseif id == "repair" or id == "flip" then
        local veh = vehicle_of(ped)
        if veh == nil then
            toast("Tu n'es pas dans un véhicule")
        elseif id == "repair" then
            native("VEHICLE::SET_VEHICLE_FIXED", "h->", veh)
            native("VEHICLE::SET_VEHICLE_DIRT_LEVEL", "h,f32->", veh, 0)
            toast("Véhicule remis à neuf")
        else
            native("VEHICLE::SET_VEHICLE_ON_GROUND_PROPERLY", "h,b,i32,b->b", veh, true, 0, true)
            toast("Véhicule remis sur ses roues")
        end
    elseif id == "go_waypoint" then
        local x, y = waypoint()
        if x == nil then
            toast("Place d'abord un repère sur la carte")
        else
            warp_to(ped, x, y, nil, "Arrivé au repère")
        end
    elseif id == "place" then
        local place = PLACES[at.place]
        warp_to(ped, place[2], place[3], nil, place[1])
    elseif id == "go_back" then
        if before == nil then
            toast("Tu ne t'es pas encore téléporté")
        else
            warp_to(ped, before[1], before[2], before[3], "Revenu en arrière")
        end
    elseif id == "save_spot" then
        local x, y, z = coords(vehicle_of(ped) or ped)
        if x ~= nil then
            vise.storage.set("spot", { x, y, z })
            toast("Position enregistrée")
        end
    elseif id == "go_spot" then
        local spot = vise.storage.get("spot")
        if type(spot) == "table" and type(spot[3]) == "number" then
            warp_to(ped, spot[1], spot[2], spot[3], "Revenu à ta position")
        else
            toast("Aucune position enregistrée")
        end
    elseif id == "go_camera" then
        if cam == nil then
            toast("Allume d'abord la caméra libre")
        else
            warp_to(ped, cam.x, cam.y, cam.z, "Placé à la caméra")
        end
    end
end

local frame = 0
local regen_at = 0

-- What has to be said again while an option is on.
local function keep(ped, now, dt, menu_open)
    if on.god and frame % 30 == 0 then
        native("ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", ped, true)
    end
    if on.stamina and frame % 20 == 0 then
        native("PED::CHANGE_PED_STAMINA", "h,f32->b", ped, 100)
    end
    if on.breath and frame % 60 == 0 then
        native("PED::SET_PED_MAX_TIME_UNDERWATER", "h,f32->", ped, 100000)
    end
    if on.ragdoll then
        native("PED::SET_PED_CAN_RAGDOLL", "h,b->", ped, false)
    end
    if on.invisible and frame % 10 == 0 then
        native("ENTITY::SET_ENTITY_VISIBLE", "h,b->", ped, false)
    end
    if on.wanted and frame % 15 == 0 then
        native("PLAYER::CLEAR_PLAYER_WANTED_LEVEL", "h->", ped)
    end
    if on.cops and frame % 30 == 0 then
        native("PLAYER::SET_POLICE_IGNORE_PLAYER", "h,b->", ped, true)
    end
    if on.everyone and frame % 30 == 0 then
        native("PLAYER::SET_EVERYONE_IGNORE_PLAYER", "h,b->", ped, true)
    end
    if frame % 60 == 0 then
        if on.ammo then
            native("WEAPON::_SET_PED_INFINITE_AMMO_CLIP", "h,b->", ped, true)
            native("WEAPON::_SET_PED_INFINITE_AMMO_ALL", "h,b->", ped, true)
        end
        if on.explosive then
            native("PLAYER::_SET_EXPLOSIVE_AMMO_CHEAT", "u32,b->", 0, true)
        end
        if on.fire then
            native("PLAYER::_SET_FORCE_PLAYER_CHEAT_FLAG", "u32,b->", 0, true)
        end
        if changed("damage") then
            damage(ped)
        end
        if changed("traffic") then
            traffic_cap()
        end
    end
    if on.clock and frame % 30 == 0 then
        native("CLOCK::PAUSE_CLOCK", "b->", true)
    end
    if on.regen and now >= regen_at then
        regen_at = now + 0.25
        local hp, max = health(ped)
        -- Not on a dead player: dying and its screens stay the game's.
        if hp ~= nil and hp > 0 and hp < max then
            set_health(ped, math.min(max, hp + math.max(1, max * 0.025)))
        end
    end
    if on.car_god and frame % 30 == 0 then
        local veh = vehicle_of(ped)
        if veh ~= last_vehicle then
            undo("car_god", ped)
        end
        if veh ~= nil then
            last_vehicle = veh
            native("ENTITY::SET_ENTITY_INVINCIBLE", "h,b->", veh, true)
            native("ENTITY::SET_ENTITY_CAN_BE_DAMAGED", "h,b->", veh, false)
        end
    end
    crowd()
    if warp == nil then
        jump_tick(ped, now, dt)
        run_tick(ped, now, dt)
        vehicle_tick(ped, now, dt, menu_open)
        drive_tick(ped, now)
        camera_tick(ped, dt)
    end
    warp_tick(ped, now)
end

-- ---------------------------------------------------------------- input

local open = false
local page = 1
local selected = {}
for i in ipairs(PAGES) do
    selected[i] = 1
end
local pad_used = false -- the last thing pressed was on a controller

-- Work for the game: { what to do, option }.
local queue = {}
local function later(what, id)
    queue[#queue + 1] = { what, id }
end

local function current()
    return PAGES[page].rows[selected[page]]
end

local function change(step)
    local row = current()
    if row.kind == "toggle" then
        if (step > 0) == (on[row.id] == true) then
            return
        end
    elseif row.kind ~= "step" then
        return
    end
    if row.kind == "toggle" then
        on[row.id] = not on[row.id] or nil
        if not on[row.id] then
            later(undo, row.id)
        end
    else
        local n = #row.texts
        local i = at[row.id] + step
        if row.wrap or row.run then
            i = (i - 1) % n + 1
        end
        if i < 1 or i > n then
            return
        end
        at[row.id] = i
        if row.live or changed(row.id) then
            later(apply, row.id)
        else
            later(undo, row.id)
        end
    end
    save()
end

local function activate()
    local row = current()
    if row.kind == "toggle" then
        change(on[row.id] and -1 or 1)
    elseif row.kind == "action" or row.run then
        later(act, row.id)
    elseif at[row.id] == #row.texts and not row.wrap then
        -- Past the last choice: the first again.
        at[row.id] = 1
        if row.live or changed(row.id) then
            later(apply, row.id)
        else
            later(undo, row.id)
        end
        save()
    else
        change(1)
    end
end

local function turn_page(step)
    page = (page - 1 + step) % #PAGES + 1
end

-- Held keys repeat after a short wait, like in a text field.
local repeats = {}
local function repeated(name, down, now)
    if not down then
        repeats[name] = nil
        return false
    end
    if repeats[name] == nil then
        repeats[name] = now + 0.35
        return true
    end
    if now >= repeats[name] then
        repeats[name] = now + 0.08
        return true
    end
    return false
end

local function read_input(now)
    local pressed, tapped = vise.input.just_pressed, vise.input.pad_just_pressed
    local down, held = vise.input.is_down, vise.input.pad_is_down
    if pressed("F2") or held("RB") and tapped("DPAD_LEFT") then
        open = not open
        pad_used = not pressed("F2")
        repeats = { left = now + 0.5 }
        return
    end
    if not open then
        return
    end
    if pressed("BACKSPACE") or tapped("B") then
        open = false
        return
    end
    if tapped("LB") or tapped("RB") or tapped("A") or held("DPAD_UP") or held("DPAD_DOWN") then
        pad_used = true
    elseif pressed("UP") or pressed("DOWN") or pressed("LEFT") or pressed("RIGHT") or pressed("ENTER") then
        pad_used = false
    end
    if pressed("A") or pressed("PAGEUP") or tapped("LB") then
        turn_page(-1)
    elseif pressed("E") or pressed("PAGEDOWN") or tapped("RB") then
        turn_page(1)
    end
    local n = #PAGES[page].rows
    if repeated("up", down("UP") or held("DPAD_UP"), now) then
        selected[page] = (selected[page] - 2) % n + 1
    end
    if repeated("down", down("DOWN") or held("DPAD_DOWN"), now) then
        selected[page] = selected[page] % n + 1
    end
    if repeated("left", down("LEFT") or held("DPAD_LEFT"), now) then
        change(-1)
    end
    if repeated("right", down("RIGHT") or held("DPAD_RIGHT"), now) then
        change(1)
    end
    if pressed("ENTER") or tapped("A") then
        activate()
    end
end

-- Game controls switched off while the menu is open or the camera flies, so
-- picking a row does not also jump, shoot or open the phone. Hashes of the
-- game's own actions.
local BLOCK = {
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
    for _, hash in ipairs(BLOCK) do
        native("PAD::DISABLE_CONTROL_ACTION", "i32,u32,b->", 0, hash, false)
    end
end

-- ---------------------------------------------------------------- tick

local live_at = 0
local last_ped = nil

vise.on_tick(function(dt)
    frame = frame + 1
    local now = vise.time.clock()
    dt = clamp(type(dt) == "number" and dt > 0 and dt or 1 / 60, 0.001, 0.1)
    read_input(now)
    if open or cam ~= nil then
        block_game()
    end
    local ped = player_ped()
    if ped == nil then
        return
    end
    if ped ~= last_ped then
        -- The other character: what was under way was the first one's.
        if cam ~= nil then
            on.freecam = nil
            camera_off(ped)
        end
        jump, shielded, last_ped = nil, false, ped
        run.sum, run.ramp = 0, 0
    end
    while #queue > 0 do
        local job = table.remove(queue, 1)
        job[1](job[2], ped)
    end
    keep(ped, now, dt, open)
    if open and now >= live_at then
        -- The rows that show what the game has.
        live_at = now + 0.4
        local stars = native("PLAYER::GET_PLAYER_WANTED_LEVEL", "h->i32", ped)
        local hour = native("CLOCK::GET_CLOCK_HOURS", "->i32")
        if type(stars) == "number" then
            at.stars = clamp(floor(stars), 0, 5) + 1
        end
        if type(hour) == "number" then
            at.hour = floor(hour) % 24 + 1
        end
    end
end)

if type(vise.on_unload) == "function" then
    pcall(vise.on_unload, function()
        local ped = player_ped()
        if ped == nil then
            return
        end
        if warp ~= nil then
            put(warp.body, warp.home[1], warp.home[2], warp.home[3])
            freeze(warp.body, false)
        end
        shield(ped, false)
        for id, row in pairs(ROW) do
            if row.kind == "toggle" and on[id] then
                undo(id, ped)
            elseif row.kind == "step" and not row.live and not row.run and changed(id) then
                at[id] = row.start or 1
                undo(id, ped)
            end
        end
    end)
end

-- ---------------------------------------------------------------- drawing

local function hex(s, a)
    return { tonumber(string.sub(s, 1, 2), 16) / 255, tonumber(string.sub(s, 3, 4), 16) / 255,
        tonumber(string.sub(s, 5, 6), 16) / 255, a or 1 }
end

local C = {
    panel = hex("000000", 0.93),
    glow = hex("1a0b2b"),
    black = hex("000000"),
    clear = hex("000000", 0),
    rail = hex("0b0b0b"),
    rule = hex("222222"),
    cap = hex("2a2a2a"),
    off = hex("454545"),
    off_selected = hex("bdbdbd"),
    white = hex("ffffff"),
    muted = hex("b9b9b9"),
    icon = hex("a8a8a8"),
    violet = hex("a855f7"),
    violet_light = hex("c08bff"),
    violet_dark = hex("7a22d1"),
}

local fonts = {}
local function font(weight, px)
    px = clamp(floor(px + 0.5), 6, 128)
    local key = weight .. px
    if fonts[key] == nil then
        fonts[key] = vise.ui.load_font("lib/nullsql-archivo-" .. weight .. ".ttf", px)
    end
    return fonts[key]
end

local function rect(x, y, w, h, c, r)
    vise.ui.draw_rect(x, y, w, h, c[1], c[2], c[3], c[4], r)
end

local function gradient(x, y, w, h, a, b, down)
    if not vise.ui.draw_rect_gradient(x, y, w, h, a[1], a[2], a[3], a[4], b[1], b[2], b[3], b[4], down and 1 or 0) then
        rect(x, y, w, h, a)
    end
end

local function outline(x, y, w, h, c, r, t)
    vise.ui.draw_rect_outline(x, y, w, h, c[1], c[2], c[3], c[4], r, t)
end

local function line(x1, y1, x2, y2, c, t)
    vise.ui.draw_line(x1, y1, x2, y2, c[1], c[2], c[3], c[4], t)
end

local function measure(s, f)
    return vise.ui.measure_text(s, f)
end

-- `middle` is the line's vertical middle; align 0 left, 1 centre, 2 right.
local function text(x, middle, s, c, f, align)
    local w, h = measure(s, f)
    vise.ui.draw_text(x - w * (align or 0) / 2, middle - h / 2, s, c[1], c[2], c[3], c[4], f)
    return w
end

local function mix(a, b, t)
    return { a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t }
end

-- The N of the logo as light columns: x, top, bottom in a 266 x 222 box.
local BEAMS = {
    { 9, 6.8, 215.2 }, { 16, 6, 216 }, { 23, 6, 216 }, { 30, 6, 216 }, { 37, 6, 216 },
    { 44, 6, 216 }, { 51, 6, 216 }, { 58, 6, 216 }, { 65, 6, 212.8 }, { 72, 7, 74.6 },
    { 79, 11.2, 82.9 }, { 86, 18.9, 91.3 }, { 93, 26.8, 99.6 }, { 100, 34.7, 108 }, { 107, 42.6, 116.3 },
    { 114, 50.6, 124.7 }, { 121, 58.5, 133.1 }, { 128, 66.4, 141.4 }, { 135, 74.3, 149.8 }, { 142, 82.2, 158.1 },
    { 149, 90.1, 166.5 }, { 156, 98, 174.8 }, { 163, 105.9, 183.2 }, { 170, 113.8, 191.6 }, { 177, 121.7, 199.9 },
    { 184, 129.6, 208.3 }, { 191, 137.6, 214.1 }, { 198, 145.5, 215.9 }, { 205, 25.3, 59.3 }, { 205, 73.3, 107.3 },
    { 205, 121.3, 163.3 }, { 205, 153.4, 216 }, { 212, 22.4, 56.4 }, { 212, 70.4, 104.4 }, { 212, 118.4, 160.4 },
    { 212, 161.3, 216 }, { 219, 19.4, 53.4 }, { 219, 67.4, 101.4 }, { 219, 115.4, 157.4 }, { 219, 169.2, 216 },
    { 226, 16.5, 50.5 }, { 226, 64.5, 98.5 }, { 226, 112.5, 154.5 }, { 226, 177.1, 216 }, { 233, 13.5, 47.5 },
    { 233, 61.5, 95.5 }, { 233, 109.5, 151.5 }, { 233, 185, 216 }, { 240, 10.6, 44.6 }, { 240, 58.6, 92.6 },
    { 240, 106.6, 148.6 }, { 240, 192.9, 216 }, { 247, 7.6, 41.6 }, { 247, 55.6, 89.6 }, { 247, 103.6, 145.6 },
    { 247, 200.8, 216 }, { 254, 4.7, 38.7 }, { 254, 52.7, 86.7 }, { 254, 100.7, 142.7 }, { 254, 208.7, 215.8 },
}

local function beams(x, y, h)
    local k = h / 222
    local function shade(v)
        return mix(C.white, C.violet, clamp((v - 4) / 118, 0, 1))
    end
    for _, b in ipairs(BEAMS) do
        gradient(x + b[1] * k, y + b[2] * k, math.max(1, 3 * k), (b[3] - b[2]) * k, shade(b[2]), shade(b[3]), true)
    end
end

-- Icons on a 24-unit grid centred on (cx, cy): lines { x1, y1, x2, y2, ... },
-- and rounded boxes { x, y, w, h, radius }.
local ICONS = {
    player = { boxes = { { 8.2, 3.7, 7.6, 7.6, 3.8 } }, lines = { { 4.5, 20.5, 5.4, 17.2, 7.6, 14.9, 10, 14, 14, 14, 16.4, 14.9, 18.6, 17.2, 19.5, 20.5 } } },
    star = { lines = { { 12, 3.5, 14.6, 9, 20.6, 9.8, 16.2, 14, 17.3, 20, 12, 17, 6.7, 20, 7.8, 14, 3.4, 9.8, 9.4, 9, 12, 3.5 } } },
    weapon = { boxes = { { 5, 5, 14, 14, 7 } }, lines = { { 12, 2.5, 12, 7.5 }, { 12, 16.5, 12, 21.5 }, { 2.5, 12, 7.5, 12 }, { 16.5, 12, 21.5, 12 } } },
    vehicle = { boxes = { { 5.1, 14.1, 3.8, 3.8, 1.9 }, { 15.1, 14.1, 3.8, 3.8, 1.9 } },
        lines = { { 5, 16, 3, 16, 3, 12.5, 5.5, 11.5, 8, 7, 15.5, 7, 18.5, 11.5, 21, 12.5, 21, 16, 19, 16 }, { 9, 16, 15, 16 }, { 5.5, 11.5, 18.5, 11.5 } } },
    pin = { boxes = { { 9.6, 7.6, 4.8, 4.8, 2.4 } },
        lines = { { 12, 21, 7, 14.8, 5.4, 11.5, 5.4, 8.6, 7.2, 5.4, 10.2, 3.6, 13.8, 3.6, 16.8, 5.4, 18.6, 8.6, 18.6, 11.5, 17, 14.8, 12, 21 } } },
    world = { boxes = { { 3.5, 3.5, 17, 17, 8.5 }, { 8.2, 3.5, 7.6, 17, 3.8 } }, lines = { { 3.8, 12, 20.2, 12 } } },
    camera = { boxes = { { 3, 6.5, 12.5, 11, 2 } }, lines = { { 15.5, 10.5, 21, 7.5, 21, 16.5, 15.5, 13.5 } } },
}

local function icon(name, cx, cy, u, c)
    local art, t = ICONS[name], 1.7 * u
    for _, b in ipairs(art.boxes or {}) do
        outline(cx + (b[1] - 12) * u, cy + (b[2] - 12) * u, b[3] * u, b[4] * u, c, b[5] * u, t)
    end
    for _, p in ipairs(art.lines or {}) do
        for i = 1, #p - 3, 2 do
            line(cx + (p[i] - 12) * u, cy + (p[i + 1] - 12) * u, cx + (p[i + 2] - 12) * u, cy + (p[i + 3] - 12) * u, c, t)
        end
    end
end

-- "<" or ">": the overlay font has no such arrows.
local function chevron(cx, cy, u, dir, c)
    line(cx - 2.2 * dir * u, cy - 5 * u, cx + 2.2 * dir * u, cy, c, 2 * u)
    line(cx + 2.2 * dir * u, cy, cx - 2.2 * dir * u, cy + 5 * u, c, 2 * u)
end

local function switch(right, cy, u, state, active)
    local x, y = right - 42 * u, cy - 12 * u
    rect(x, y, 42 * u, 24 * u, state and C.violet or active and C.off_selected or C.off, 12 * u)
    rect(x + (state and 21 or 3) * u, y + 3 * u, 18 * u, 18 * u, C.white, 9 * u)
end

local function draw_row(row, x, y, w, u, active)
    local cy, right = y + 23 * u, x + w - 16 * u
    local ink = active and C.black or C.white
    if active then
        rect(x, y, w, 46 * u, C.white, 9 * u)
    end
    text(x + 16 * u, cy, row.label, ink, font(active and "bold" or "regular", 17 * u))
    if row.kind == "toggle" then
        switch(right, cy, u, on[row.id] == true, active)
    elseif row.kind == "action" then
        text(right, cy, "Lancer", active and C.violet_dark or C.violet_light, font("bold", 16 * u), 2)
    else
        local i, n = at[row.id], #row.texts
        local arrows = active and C.violet_dark or C.violet
        local ends = row.wrap or row.run
        local faint = mix(active and C.white or C.black, arrows, 0.3)
        chevron(right - 4 * u, cy, u, 1, (ends or i < n) and arrows or faint)
        local tw = text(right - 20 * u, cy, row.texts[i], ink, font("bold", 16 * u), 2)
        chevron(right - 36 * u - tw, cy, u, -1, (ends or i > 1) and arrows or faint)
    end
end

local function keycap(x, cy, u, key, action)
    local kf, af = font("bold", 13 * u), font("regular", 14 * u)
    local kw = measure(key, kf)
    rect(x, cy - 11 * u, kw + 14 * u, 22 * u, C.cap, 5 * u)
    text(x + 7 * u, cy, key, C.white, kf)
    return x + kw + 21 * u + text(x + kw + 21 * u, cy, action, C.muted, af) + 18 * u
end

local function draw_menu(u)
    local x, y, w, h = 48 * u, 64 * u, 500 * u, 730 * u
    local r, head, rail = 14 * u, 132 * u, 68 * u
    rect(x, y, w, h, C.panel, r)

    -- Header: the violet light fades out to the right. Its rounded corner is
    -- made of thin strips, as a gradient has square ones.
    local strips = math.ceil(r)
    for i = 0, strips - 1 do
        local d = r - i - 0.5
        local top = r - sqrt(math.max(0, r * r - d * d))
        rect(x + i, y + top, 1, head - top, mix(C.glow, C.clear, i / (w * 0.7)))
    end
    gradient(x + strips, y, w * 0.7 - strips, head, mix(C.glow, C.clear, strips / (w * 0.7)), C.clear)
    beams(x + 28 * u, y + 24 * u, 84 * u)
    text(x + 148 * u, y + 54 * u, "NullSQL", C.white, font("wide", 32 * u))
    local active = 0
    for _, row in ipairs(PAGES[page].rows) do
        if on[row.id] or row.kind == "step" and not row.live and not row.run and changed(row.id) then
            active = active + 1
        end
    end
    local count = active == 0 and "" or active == 1 and ", 1 option active" or string.format(", %d options actives", active)
    text(x + 148 * u, y + 84 * u, PAGES[page].title .. count, C.muted, font("regular", 16 * u))

    -- Categories.
    rect(x, y + head, rail, h - head, C.rail, r)
    rect(x, y + head, rail, r, C.rail)
    rect(x + rail - r, y + h - r, r, r, C.rail)
    for i, entry in ipairs(PAGES) do
        local cy = y + head + (12 + 56 * i - 28) * u
        icon(entry.icon, x + rail / 2, cy, 0.92 * u, i == page and C.white or C.icon)
        if i == page then
            rect(x, cy - 16 * u, 3 * u, 32 * u, C.violet, 1.5 * u)
        end
    end

    for i, row in ipairs(PAGES[page].rows) do
        draw_row(row, x + 80 * u, y + (146 + 46 * (i - 1)) * u, w - 94 * u, u, i == selected[page])
    end

    -- Footer: what the row does, then the keys.
    local fy = y + h - 88 * u
    rect(x + rail, fy, w - rail, math.max(1, u), C.rule)
    text(x + rail + 26 * u, fy + 26 * u, current().hint, C.muted, font("regular", 15 * u))
    local kx, ky = x + rail + 26 * u, fy + 58 * u
    local row = current()
    local verb = (row.kind == "action" or row.run) and "Lancer" or row.kind == "step" and "Changer" or "Activer"
    kx = keycap(kx, ky, u, pad_used and "A" or "Entrée", verb)
    kx = keycap(kx, ky, u, pad_used and "LB RB" or "A E", "Catégorie")
    keycap(kx, ky, u, pad_used and "B" or "F2", "Fermer")
end

local function draw_toast(vw, vh, u)
    if toast_text == "" or vise.time.clock() > toast_until then
        return
    end
    local f = font("bold", 16 * u)
    local tw = measure(toast_text, f)
    local w, h = tw + 48 * u, 44 * u
    local x, y = (vw - w) / 2, vh - 140 * u
    rect(x, y, w, h, C.panel, 10 * u)
    rect(x, y + 12 * u, 3 * u, h - 24 * u, C.violet, 1.5 * u)
    text(x + 24 * u, y + h / 2, toast_text, C.white, f)
end

local function draw_speed(vw, vh, u)
    if not on.speedo or speed_ms == nil then
        return
    end
    local kmh = floor(speed_ms * 3.6 + 0.5)
    local right, bottom = vw - 56 * u, vh - 56 * u
    text(right, bottom - 24 * u, "km/h", C.muted, font("bold", 16 * u), 2)
    text(right - 50 * u, bottom - 38 * u, string.format("%d", kmh), C.white, font("wide", 58 * u), 2)
    -- Light columns that fill up to 250 km/h.
    for i = 0, 27 do
        local lit = kmh / 250 * 28 > i
        rect(right - 194 * u + i * 7 * u, bottom, 3 * u, 14 * u, lit and mix(C.violet, C.white, i / 27) or C.off)
    end
end

vise.ui.on_hud(function()
    local vw, vh = vise.ui.viewport_size()
    if vw <= 0 or vh <= 0 then
        return
    end
    local u = vh / 900
    draw_speed(vw, vh, u)
    draw_toast(vw, vh, u)
    if open then
        draw_menu(u)
    end
end)

log("loaded; F2 or RB + D-pad left opens the menu")
