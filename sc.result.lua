

LogToConsole([==[


]==])
local userids = "3432"
local main_id = userids

if type(tonumber) == "function" then
    main_id = tonumber(main_id)
else
    local num = string.match(main_id, "%d+")
    if num then
        main_id = tonumber and tonumber(num) or num  
    else
        main_id = userids
    end
end

LogToConsole("UserID : " .. GetLocal().userID)
LogToConsole("Script ID : " .. main_id)
LogToConsole([==[


]==])
local src = debug.getinfo(GetLocal).short_src
local uid = main_id

local function main()
    if GetLocal().userID == uid and src == "[C]" then
        local success, err = pcall(function()
            sendNotification("SCRIPT IS RUNNING!")

            local function toggle(bool)
                local tog = {
                    "NoClip and Ghost",
                    "Slow Fall",
                    "Anti Punch",
                    "Anti Lava",
                    "Antibounce",
                    "No Name",
                    "Moonwalk",
                    "No Walk"
                }
                for _, tt in ipairs(tog) do
                    local ok, toggleErr = pcall(function() EditToggle(tt, bool) end)
                    if not ok then
                        LogToConsole("`4Error toggling "..tt..": "..toggleErr)
                    end
                end
            end
            
            local function et()
                toggle(true)
            end
            
            local function ef()
                toggle(false)
            end

            -- Function to handle punching action
            local function punch(x, y, z, v)
                local ok, pathErr = pcall(function() FindPath(x, y+1) end)
                if not ok then
                    LogToConsole("`4Pathfinding error: "..pathErr)
                    return false
                end
                
                local pkt = {
                    Sleep(delay), 
                    x = GetLocal().posX, 
                    y = GetLocal().posY, 
                    px = x, 
                    py = y, 
                    type = 3, 
                    value = z, 
                    state = v, 
                    netid = GetLocal().netID 
                }
                
                local ok, sendErr = pcall(function() SendPacketRaw(false, pkt) end)
                if not ok then
                    LogToConsole("`4Packet send error: "..sendErr)
                    return false
                end
                return true
            end

            local function ab(ab)
                if not ab or not ab.value then return false end
                
                if ab.value == 18 then
                    return true
                end
                
                if ab.state == 2576 or ab.state == 2608 or ab.state == 2592 or ab.state == 2560 or ab.state == 2568 then
                    if pstate == "random" or rstate == "random" or sstate == "random" then
                        pstate = math.random(-9999999999, -9999997770)
                        rstate = math.random(-9999999999, -9999997770)
                        sstate = math.random(-9999999999, -9999997770)
                    end
                    
                    if mode == "rgt" then
                        local ok, tileErr = pcall(function()
                            local tileBg2 = tile.setBg(tile.getTile(ab.px, ab.py), 0)
                            local tileFg = tile.setFg(tile.getTile(ab.px, ab.py), 0)
                        end)
                        if not ok then
                            LogToConsole("`4Tile modification error: "..tileErr)
                        end
                        
                        if rmode == "punch" then
                            LogToConsole("Get State : " .. tostring(rstate))
                            LogToConsole("Get Hand : " .. tostring(rhand))
                            et()
                            SendPacket(2,"action|input\\n|text|/sleep")
                            
                            local punchOk = punch(ab.px, ab.py, rhand, rstate)
                            if punchOk then
                                LogToConsole("`2[   Success Punching   ]")
                                pcall(function() tile.setBg(tile.getTile(ab.px, ab.py), 758) end)
                            else
                                LogToConsole("`4Failed")
                            end
                            Sleep(80)
                            ef()
                        elseif rmode == "put" then
                            local ok, putErr = pcall(function()
                                local tileBg = tile.setBg(tile.getTile(ab.px, ab.py), 758)
                                local tileFg = tile.setFg(tile.getTile(ab.px, ab.py), 0)
                                if tileBg and tileFg then
                                    LogToConsole("`2[ Success, Now you can put block to roulette ]")
                                end
                                if ab.value == rhand then
                                    if punch(ab.px, ab.py, rhand, rstate) then
                                        LogToConsole("`2success")
                                    else
                                        LogToConsole("`4Failed to put")
                                    end
                                end
                            end)
                            if not ok then
                                LogToConsole("`4Put error: "..putErr)
                            end
                            ef()
                        end
                    end

                    if mode == "gtps" then
                        et()
                        Sleep(delay)
                        LogToConsole("Get State : " .. tostring(pstate))
                        LogToConsole("Get Hand : " .. tostring(phand))
                        
                        local punchOk = punch(ab.px, ab.py, phand, pstate)
                        if punchOk then
                            LogToConsole("`2[   Success Punching   ]")
                        else
                            LogToConsole("`4Failed")
                        end
                        ef()
                    end
                end
                return false
            end

            -- Function to count the talk bubbles and perform actions
            local function count()
                local ok, hookErr = pcall(function()
                    AddHook(function(a)
                        if not a then return false end
                        
                        if a.v1 == "OnTalkBubble" and a.v3:find("That area is owned by") then
                            return true
                        end
                        
                        if a.v1 == "OnTalkBubble" and a.v3:find("spun the wheel and got") and
                           (a.v3:find("`4(%d+)``!") or a.v3:find("`b(%d+)``!") or a.v3:find("`2(%d+)``!")) then
                            local SpunNumber = a.v3:match("`4(%d+)``!") or a.v3:match("`b(%d+)``!") or a.v3:match("`2(%d+)``!")
                            local Reme, Qeme
                            
                            if SpunNumber == "19" or SpunNumber == "28" then
                                Reme = 0
                                Qeme = (SpunNumber == "19") and 9 or 8
                            else
                                local Num1, Num2 = math.floor(SpunNumber / 10), SpunNumber % 10
                                Reme = Num1 + Num2
                                if Reme > 10 then
                                    Reme = Reme % 10
                                elseif Reme == 10 then
                                    Reme = math.floor(Reme / 10)
                                end
                                Qeme = Num2
                            end
                            
                            local ok, sendErr = pcall(function()
                                SendVariant({
                                    v1 = "OnTalkBubble",
                                    v2 = a.v2,
                                    v3 = a.v3 .. "`8[ `5REME : `0" .. Reme .. "`8] [ `6QEME : `0" .. Qeme .. "`8]"
                                })
                            end)
                            if not ok then
                                LogToConsole("`4Variant send error: "..sendErr)
                            end
                            
                            return true
                        end
                        return false
                    end, "OnVariant")
                end)
                if not ok then
                    LogToConsole("`4Count hook error: "..hookErr)
                end
            end

            -- Function to show dialog
            local function dal()
                local ok, dialogErr = pcall(function()
                    sendDialog({
                        title = "Tutorial Casino Wangy V10",
                        message = [==[

1. Cara setting main config
- Mode : "rgt" (jika main di server original) / "gtps" (jika main di server gtps)
- Delay : untuk mengatur cepat lambatnya punch (1000 = 1 detik)
- realFake : true (jika ingin hitung reme qeme) / false (jika tidak ingin hitung reme qeme)
- sc : untuk mengatur script yang ingin dijalankan (misal nama sc "test.lua" maka diisi "test.lua" dan saat di run script otomatis menjalankan sc tersebut)

2. Cara setting RGT Mode
 - rmode : "punch" (jika ingin punch) / "put" (jika ingin menjalankan roulette menggunakan mode "put")
 - rstate : untuk mengatur state punch (wajib di ganti setelah 1x punch contoh : 10, 11, 12, 13, dst sampai 20)
 - rhand : untuk mengatur hand punch yang ingin kita pakai saat punch roullette (bebas mau pakai hand berapa saja asal ada di inventory)

3. Cara setting GTPS Mode
 - pstate : untuk mengatur state punch (wajib di ganti setelah 1x punch contoh : -10, -11, -12, -13, dst sampai -20) pakai minus (-)
 - phand : untuk mengatur hand punch yang ingin kita pakai saat punch roullette (gtps wajib pakai hand 18) 
                        
WORLD TEST :
REYVINALDO (Real Growtopia Server) RGT
ZX2N (Creative Private Server) GTPS

=====================================
]==], confirm = "oke"})
                end)
                if not ok then
                    LogToConsole("`4Dialog error: "..dialogErr)
                end
            end

            -- Hook for help command
            local function ivynnio(type, str)
                if not str then return false end
                
                if str:find("/vhelp") then
                    dal()
                    return true
                end
                return false
            end

            -- Adding hooks with error handling
            local ok, hookErr = pcall(function()
                AddHook(ivynnio, "OnSendPacket")
                AddHook(ab, "OnSendPacketRaw")
                if realFake == true then
                    count()
                end
            end)
            if not ok then
                LogToConsole("`4Hook error: "..hookErr)
            end
        end)
        
        if not success then
            LogToConsole("`4Script error: "..tostring(err))
        end
    else
        LogToConsole([[`4SCRIPT ERROR: Bypass Detected, wrong userid!]])
    end
end

-- Run main with error handling
local ok, err = pcall(main)
if not ok then
    LogToConsole("`4Critical script error: "..tostring(err))
end
--IvynnioCommunity
