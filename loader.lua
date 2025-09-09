-- CASINO WANGY V9.4 LOADER WITH AUTO STOP & RESET
-- /vhelp for tutorial


-- [ MAIN CONFIG ] --
mode = "rgt"    -- "rgt" or "gtps"
delay = 100     -- ms delay
realFake = true -- enable features
sc = "SCRIPT_NAME"  -- script filename




-- [ RGT MODE ] --
rmode = "punch" -- "put" or "punch"
rstate = 17     -- punch state
rhand = 3       -- item ID (3 = dirt seed)




-- [ GTPS MODE ] --
pstate = -13
phand = 18 -- 18 only for gtps






























path = "/sdcard/Android/data/launcher.powerkuy.growlauncher/files/ScriptLua/"..sc

local function stopScript()
    if _G._CASINO_WANGY_RUNNING then
        LogToConsole("`6[STOP] Stopping existing script...")

        local hooks = {
            "OnSendPacket",
            "OnSendPacketRaw", 
            "OnVariant",
            "OnTalkBubble",
            "OnConsoleMessage"
        }
        for _, hook in ipairs(hooks) do
            pcall(function() RemoveHook(hook) end)
        end

        local toggles = {
            "NoClip and Ghost",
            "Slow Fall",
            "Anti Punch",
            "Anti Lava",
            "Antibounce",
            "No Name",
            "Moonwalk",
            "No Walk"
        }
        for _, toggle in ipairs(toggles) do
            pcall(EditToggle, toggle, false)
        end

        pcall(function() RemoveTimer("Casino_Timer") end)
        pcall(function() RemoveTimer("Another_Timer") end)

        _G._CASINO_WANGY_RUNNING = false
        LogToConsole("`2[STOP] Script stopped successfully!")
    end
end

stopScript()
Sleep(500)

if _G._CASINO_WANGY_RUNNING then
    LogToConsole("`4[ERROR] Script masih berjalan! Tidak bisa dijalankan lagi.")
    return
end
_G._CASINO_WANGY_RUNNING = true

file = io.open(path, "r")
if file then
    script = file:read("*all")
    file:close()

    LogToConsole("`2[LOADER] Starting main script...")
    local ok, err = pcall(function()
        load(script)()
    end)

    if not ok then
        LogToConsole("`4[ERROR] Script execution failed: "..tostring(err))
        _G._CASINO_WANGY_RUNNING = false 
    end
else
    LogToConsole("`4[ERROR] Script file not found: "..sc)
    _G._CASINO_WANGY_RUNNING = false
end