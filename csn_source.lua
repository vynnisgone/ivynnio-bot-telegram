-- script by Ivynnio (@Reyvinaldo)

local pref = require("preferences")
local saved = pref:new("roulette_punch.json")

local _getInventory = getInventory    or GetInventory
local _getItemInfo  = getItemInfoByID or GetItemInfoByID
local _sendVariant  = sendVariant     or SendVariant

-- ====================== CONFIG (diisi otomatis oleh bot) ======================
local userids = "PLACEHOLDER_USER_ID"   -- bot mengganti dengan userID GrowID (angka)

-- ====================== GROWID LOCK (seperti script 1) ======================
local function isAllowed()
    local p = GetLocal()
    if not p then return false end
    local uid = tonumber(userids)
    return uid ~= nil and p.userID == uid
end

local function rejectLock()
    _sendVariant({
        v1 = "OnDialogRequest",
        v2 = [[
set_default_color|`4
add_label_with_icon|big|`wACCESS DENIED``|left|32
add_spacer|small|
add_textbox|`4Fitur terkunci.``|
add_textbox|GrowID tidak diizinkan.
add_spacer|small|
add_textbox|Hubungi owner script.
add_quick_exit|
add_textbox|`5script by Ivynnio (@Reyvinaldo)``|
]]
    })
end

local function guard()
    if not isAllowed() then
        rejectLock()
        return false
    end
    return true
end

if not isAllowed() then
    rejectLock()
end

-- ====================== DATA ======================
local pending = { x = 0, y = 0 }

local RGT_MIN = 1
local RGT_MAX = 50

local last = {
    rgt_state  = saved:get("rgt_state", 15),
    rgt_punch  = saved:get("rgt_punch", 18),
    gtps_state = saved:get("gtps_state", -1),
    gtps_punch = saved:get("gtps_punch", 18)
}

if type(last.rgt_state) ~= "number" or last.rgt_state < RGT_MIN or last.rgt_state > RGT_MAX then
    last.rgt_state = 15
end

local invState = { mode = "rgt", page = 1, query = "" }
local PER_PAGE = 15
local spinHistory = {}

local COUNTER_MODES = {
    off  = "Mati",
    reme = "Reme Counter",
    qeme = "Qeme Counter",
    both = "Reme & Qeme Counter"
}

local DEFAULT_TEXT = {
    reme = "`8[ `5REME : `0{reme}`8]",
    qeme = "`8[ `6QEME : `0{qeme}`8]"
}

local counterMode = saved:get("counter_mode", "both")
if not COUNTER_MODES[counterMode] then counterMode = "both" end

local counterText = {
    reme = saved:get("counter_text_reme", DEFAULT_TEXT.reme),
    qeme = saved:get("counter_text_qeme", DEFAULT_TEXT.qeme)
}

local function saveCounter()
    saved:set("counter_mode", counterMode)
    saved:set("counter_text_reme", counterText.reme)
    saved:set("counter_text_qeme", counterText.qeme)
    saved:save()
end

local function calcRemeQeme(num)
    num = tonumber(num)
    if not num then return nil, nil end
    local reme, qeme
    if num == 19 or num == 28 then
        reme = 0
        qeme = (num == 19) and 9 or 8
    else
        local n1, n2 = math.floor(num / 10), num % 10
        reme = n1 + n2
        if reme > 10 then
            reme = reme % 10
        elseif reme == 10 then
            reme = 1
        end
        qeme = n2
    end
    return reme, qeme
end

local function expand(tpl, num, reme, qeme)
    local s = tpl
    s = s:gsub("{num}", tostring(num))
    s = s:gsub("{reme}", tostring(reme))
    s = s:gsub("{qeme}", tostring(qeme))
    return s
end

local function buildCounterText(num)
    if counterMode == "off" then return "" end
    local reme, qeme = calcRemeQeme(num)
    if not reme then return "" end
    local r = expand(counterText.reme, num, reme, qeme)
    local q = expand(counterText.qeme, num, reme, qeme)
    if counterMode == "reme" then return r end
    if counterMode == "qeme" then return q end
    return r .. " " .. q
end

local function historyText(num)
    if counterMode == "off" then return "" end
    local reme, qeme = calcRemeQeme(num)
    if not reme then return "" end
    if counterMode == "reme" then return "`9[Reme " .. reme .. "]``" end
    if counterMode == "qeme" then return "`9[Qeme " .. qeme .. "]``" end
    return "`9[Reme " .. reme .. " | Qeme " .. qeme .. "]``"
end

local function cleanText(s, fallback)
    s = tostring(s or "")
    s = s:gsub("[|\r\n]", "")
    s = s:match("^%s*(.-)%s*$")
    if #s > 80 then s = s:sub(1, 80) end
    if s == "" then return fallback end
    return s
end

-- ====================== PUNCH ======================
local function playEffect(tx, ty)
    if not guard() then return end
    local x = tx * 32
    local y = ty * 32
    for i = 1, 5 do
        sendPacketRaw(true, {
            type = 17,
            value = 0,
            x = x + math.random(-18, 18),
            y = y + math.random(-18, 18),
            px = tx,
            py = ty
        })
    end
end

local function sendPunch(tx, ty, stateValue, punchId)
    if not guard() then return end
    local p = getLocal()
    if not p then return end

    sendPacketRaw(false, {
        type = 3,
        value = tonumber(punchId) or 18,
        state = tonumber(stateValue) or 0,
        x = p.posX,
        y = p.posY,
        px = tx,
        py = ty
    })

    playEffect(tx, ty)

    _sendVariant({
        v1 = "OnDialogRequest",
        v2 = [[
set_default_color|`2
add_label_with_icon|big|`wPunch Sent``|left|758
add_spacer|small|
add_textbox|Punch berhasil dikirim.|
add_quick_exit|
add_textbox|`5script by Ivynnio (@Reyvinaldo)``|
]]
    })
end

-- ====================== INVENTORY ======================
local function findItem(id)
    if not guard() then return nil end
    id = tonumber(id)
    if not id then return nil end

    local inv = _getInventory()
    if inv == nil then
        local p = getLocal()
        if p and p.inventory then inv = p.inventory end
    end
    if not inv then return nil end

    for _, item in pairs(inv) do
        local iid = tonumber(item.id or item.itemID)
        if iid == id then
            local ok, info = pcall(_getItemInfo, id)
            return {
                id = id,
                amount = item.amount or item.count or 1,
                name = (ok and info and info.name) or "Item"
            }
        end
    end
    return nil
end

local function getInvList(query)
    if not guard() then return {} end
    local inv = _getInventory()
    if inv == nil then
        local p = getLocal()
        if p and p.inventory then inv = p.inventory end
    end

    query = (query or ""):lower()
    local list = {}
    if inv then
        for _, item in pairs(inv) do
            local id = tonumber(item.id or item.itemID)
            if id then
                local ok, info = pcall(_getItemInfo, id)
                local name = (ok and info and info.name) or "Item"
                if query == "" or name:lower():find(query, 1, true) or tostring(id):find(query, 1, true) then
                    table.insert(list, { id = id, name = name, amount = item.amount or item.count or 1 })
                end
            end
        end
    end
    table.sort(list, function(a, b) return a.id < b.id end)
    return list
end

local function showInventoryList(mode, page, query)
    if not guard() then return end
    invState.mode = mode
    invState.query = query or ""

    local list = getInvList(invState.query)
    local pages = math.max(1, math.ceil(#list / PER_PAGE))
    page = math.min(math.max(page or 1, 1), pages)
    invState.page = page

    local d = "set_default_color|`o\n"
    d = d .. "add_label_with_icon|big|`wInventory List``|left|758|\n"
    d = d .. "add_textbox|Halaman " .. page .. "/" .. pages .. " (" .. #list .. " item)|\n"

    if invState.query ~= "" then
        d = d .. "add_textbox|Filter: `9" .. invState.query .. "``|\n"
    end

    d = d .. "add_button|inv_search|`9Search``|noflags|0|0|\n"
    d = d .. "add_spacer|small|\n"

    if #list == 0 then
        d = d .. "add_textbox|Item tidak ditemukan.|\n"
    else
        local first = (page - 1) * PER_PAGE + 1
        local last_i = math.min(page * PER_PAGE, #list)
        for i = first, last_i do
            local it = list[i]
            d = d .. "add_label_with_icon|small|" .. i .. ". `w" .. it.name .. "`` (" .. it.id .. ") x" .. it.amount .. "|left|" .. it.id .. "|\n"
            d = d .. "add_button|use_" .. mode .. "_" .. it.id .. "|`2Gunakan ID``|noflags|0|0|\n"
        end
    end

    d = d .. "add_spacer|small|\n"
    if page > 1 then d = d .. "add_button|inv_prev|`wPrev``|noflags|0|0|\n" end
    if page < pages then d = d .. "add_button|inv_next|`wNext``|noflags|0|0|\n" end
    d = d .. "add_button|back_" .. mode .. "|`wKembali ke Setting``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

local function showSearchDialog(mode)
    if not guard() then return end
    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`wSearch Item``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Masukkan nama atau ID item:|\n"
    d = d .. "add_text_input|search_query|Cari|" .. (invState.query or "") .. "|20|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|do_search|`2Cari``|noflags|0|0|\n"
    d = d .. "add_button|clear_search|`4Hapus Filter``|noflags|0|0|\n"
    d = d .. "add_button|back_inv|`wBatal``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

-- ====================== EDIT DIALOGS (State & Punch) ======================
local function showEditState(mode)
    if not guard() then return end
    local current = (mode == "gtps") and last.gtps_state or last.rgt_state
    local title = (mode == "gtps") and "Edit State GTPS" or "Edit State RGT"
    local note = (mode == "gtps") and "State bebas" or ("State " .. RGT_MIN .. " - " .. RGT_MAX)

    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`w" .. title .. "``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|" .. note .. "|\n"
    d = d .. "add_text_input|state_value|State|" .. tostring(current) .. "|6|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|save_state_" .. mode .. "|`2Simpan``|noflags|0|0|\n"
    d = d .. "add_button|back_" .. mode .. "|`wBatal``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

local function showEditPunch(mode)
    if not guard() then return end
    local current = (mode == "gtps") and last.gtps_punch or last.rgt_punch
    local title = (mode == "gtps") and "Edit Punch ID GTPS" or "Edit Punch ID RGT"

    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`w" .. title .. "``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Masukkan Punch ID:|\n"
    d = d .. "add_text_input|punch_id|Punch ID|" .. tostring(current) .. "|6|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|save_punch_" .. mode .. "|`2Simpan``|noflags|0|0|\n"
    d = d .. "add_button|back_" .. mode .. "|`wBatal``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

-- ====================== DIALOG RGT / GTPS ======================
local function showRGTDialog()
    if not guard() then return end

    local found = findItem(last.rgt_punch)
    local status = ""
    if found then
        status = "add_label_with_icon|small|`2Tersedia: `w" .. found.name .. "`` x" .. found.amount .. "|left|" .. found.id .. "|\n"
    else
        status = "add_textbox|`4Item tidak tersedia di inventory``|\n"
    end

    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`wRGT Setting``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Tile: " .. pending.x .. ", " .. pending.y .. "|\n"
    d = d .. "add_spacer|small|\n"

    d = d .. "add_textbox|State : `w" .. last.rgt_state .. "``|\n"
    d = d .. "add_button|edit_state_rgt|`9Edit``|noflags|0|0|\n"
    d = d .. "add_spacer|small|\n"

    d = d .. "add_textbox|Punch ID : `w" .. last.rgt_punch .. "``|\n"
    d = d .. "add_button|edit_punch_rgt|`9Edit``|noflags|0|0|\n"
    d = d .. status
    d = d .. "add_spacer|small|\n"

    d = d .. "add_textbox|`4Catatan: Punch hanya bisa jalan jika item ada di inventory``|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|check_inv_rgt|`wCheck Inventory``|noflags|0|0|\n"
    d = d .. "add_button|do_punch_rgt|`2Punch``|noflags|0|0|\n"
    d = d .. "add_button|cancel|`4Cancel``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

local function showGTPSDialog()
    if not guard() then return end

    local found = findItem(last.gtps_punch)
    local status = ""
    if found then
        status = "add_label_with_icon|small|`2Tersedia: `w" .. found.name .. "`` x" .. found.amount .. "|left|" .. found.id .. "|\n"
    else
        status = "add_textbox|`4Item tidak tersedia di inventory``|\n"
    end

    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`wGTPS Setting``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Tile: " .. pending.x .. ", " .. pending.y .. "|\n"
    d = d .. "add_spacer|small|\n"

    d = d .. "add_textbox|State : `w" .. last.gtps_state .. "``|\n"
    d = d .. "add_button|edit_state_gtps|`9Edit``|noflags|0|0|\n"
    d = d .. "add_spacer|small|\n"

    d = d .. "add_textbox|Punch ID : `w" .. last.gtps_punch .. "``|\n"
    d = d .. "add_button|edit_punch_gtps|`9Edit``|noflags|0|0|\n"
    d = d .. status
    d = d .. "add_spacer|small|\n"

    d = d .. "add_textbox|`4Catatan: Punch hanya bisa jalan jika item ada di inventory``|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|check_inv_gtps|`wCheck Inventory``|noflags|0|0|\n"
    d = d .. "add_button|do_punch_gtps|`2Punch``|noflags|0|0|\n"
    d = d .. "add_button|cancel|`4Cancel``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

-- ====================== FUN SETTING ======================
local function showFunSetting(msg)
    if not guard() then return end
    local function opt(key, color)
        local mark = (counterMode == key) and " [dipakai]" or ""
        return "add_button|cnt_" .. key .. "|" .. color .. COUNTER_MODES[key] .. mark .. "``|noflags|0|0|\n"
    end

    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`wFun Setting``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Counter: `w" .. COUNTER_MODES[counterMode] .. "``|\n"
    d = d .. "add_textbox|Hasil counter muncul di bubble chat hasil spin.|\n"
    if msg then
        d = d .. "add_textbox|`9" .. msg .. "``|\n"
    end
    d = d .. "add_spacer|small|\n"
    d = d .. opt("reme", "`9")
    d = d .. opt("qeme", "`9")
    d = d .. opt("both", "`9")
    d = d .. opt("off", "`4")
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|ct_edit|`9Custom Text``|noflags|0|0|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|back_main|`wKembali``|noflags|0|0|\n"
    d = d .. "add_button|cancel|`4Cancel``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

local function showCounterText(msg)
    if not guard() then return end
    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`wCustom Text``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Placeholder: {reme}  {qeme}  {num}|\n"
    d = d .. "add_textbox|Kode warna game boleh dipakai.|\n"
    if msg then
        d = d .. "add_textbox|`9" .. msg .. "``|\n"
    end
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Teks Reme:|\n"
    d = d .. "add_textbox|`o" .. counterText.reme .. "``|\n"
    d = d .. "add_button|edit_ct_reme|`9Edit Reme``|noflags|0|0|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Teks Qeme:|\n"
    d = d .. "add_textbox|`o" .. counterText.qeme .. "``|\n"
    d = d .. "add_button|edit_ct_qeme|`9Edit Qeme``|noflags|0|0|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|ct_reset|`4Reset Default``|noflags|0|0|\n"
    d = d .. "add_button|back_fun|`wKembali``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

local function showEditCounterText(kind)
    if not guard() then return end
    local current = (kind == "reme") and counterText.reme or counterText.qeme
    local title = (kind == "reme") and "Edit Teks Reme" or "Edit Teks Qeme"

    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`w" .. title .. "``|left|758|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_textbox|Placeholder: {reme} {qeme} {num}|\n"
    d = d .. "add_text_input|ct_value|Teks|" .. current .. "|80|\n"
    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|save_ct_" .. kind .. "|`2Simpan``|noflags|0|0|\n"
    d = d .. "add_button|back_ct|`wBatal``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

-- ====================== SPIN & MODE ======================
local function showSpinHistory()
    if not guard() then return end
    local d = "set_default_color|`2\n"
    d = d .. "add_label_with_icon|big|`wRiwayat Spin``|left|758|\n"
    d = d .. "add_spacer|small|\n"

    if #spinHistory == 0 then
        d = d .. "add_textbox|Belum ada hasil spin yang tercatat.|\n"
    else
        for i, s in ipairs(spinHistory) do
            local extra = historyText(s.num)
            if extra ~= "" then extra = " " .. extra end
            d = d .. "add_textbox|" .. i .. ". `w" .. s.who .. "`` dapat angka `2" .. s.num .. "``" .. extra .. "|\n"
        end
    end

    d = d .. "add_spacer|small|\n"
    d = d .. "add_button|back_main|`wKembali``|noflags|0|0|\n"
    d = d .. "add_button|cancel|`4Cancel``|noflags|0|0|\n"
    d = d .. "add_quick_exit|\n"
    d = d .. "add_textbox|`5script by Ivynnio (@Reyvinaldo)``|\n"

    _sendVariant({ v1 = "OnDialogRequest", v2 = d })
end

local function showMainChoice()
    if not guard() then return end
    _sendVariant({
        v1 = "OnDialogRequest",
        v2 = string.format([[
set_default_color|`2
add_label_with_icon|big|`wPilih Mode``|left|758
add_spacer|small|
add_textbox|Tile: %d, %d|
add_spacer|small|
add_button|check_spin|`9Check Spin``|noflags|0|0|
add_button|fun_setting|`9Fun Setting``|noflags|0|0|
add_spacer|small|
add_button|mode_rgt|`2RGT``|noflags|0|0|
add_button|mode_gtps|`9GTPS``|noflags|0|0|
add_spacer|small|
add_button|cancel|`4Cancel``|noflags|0|0|
add_quick_exit|
add_textbox|`5script by Ivynnio (@Reyvinaldo)``|
]], pending.x, pending.y)
    })
end

-- ====================== HOOK ======================
local sentTexts = {}

addHook(function(var)
    if not guard() then return end
    if not var then return end

    if var.v1 == "OnConsoleMessage" then
        local msg = (tostring(var.v2 or ""):gsub("`.", ""))
        local who, num = msg:match("^%[?(.-) spun the wheel and got (%d+)")
        if who and num then
            table.insert(spinHistory, 1, { who = who, num = num })
            if #spinHistory > 20 then table.remove(spinHistory) end
        end
        return
    end

    if var.v1 == "OnTalkBubble" and counterMode ~= "off" then
        local text = tostring(var.v3 or "")
        if sentTexts[text] then
            sentTexts[text] = nil
            return
        end
        if not text:find("spun the wheel and got", 1, true) then return end
        local n = text:match("`4(%d+)``!") or text:match("`b(%d+)``!") or text:match("`2(%d+)``!")
        if not n then return end
        local extra = buildCounterText(n)
        if extra == "" then return end
        local newText = text .. " " .. extra
        sentTexts[newText] = true
        _sendVariant({
            v1 = "OnTalkBubble",
            v2 = var.v2,
            v3 = newText
        })
        return true
    end
end, "onVariant")

addHook(function(pkt)
    if not guard() then return end
    if not pkt or pkt.type ~= 3 or pkt.value ~= 18 then return end

    pending.x = pkt.px
    pending.y = pkt.py

    playEffect(pending.x, pending.y)
    showMainChoice()

    return true
end, "onSendPacketRaw")

addHook(function(type, packet)
    if not guard() then return end
    if type ~= 2 or not packet:find("dialog_return") then return end

    local button = packet:match("buttonClicked|(.-)\n") or packet:match("buttonClicked|(.+)")
    if not button or button == "cancel" then return end

    -- Main
    if button == "check_spin" then showSpinHistory() return end
    if button == "back_main" then showMainChoice() return end
    if button == "fun_setting" or button == "back_fun" then showFunSetting() return end
    if button == "mode_rgt" then showRGTDialog() return end
    if button == "mode_gtps" then showGTPSDialog() return end

    -- Edit State / Punch
    if button == "edit_state_rgt" then showEditState("rgt") return end
    if button == "edit_state_gtps" then showEditState("gtps") return end
    if button == "edit_punch_rgt" then showEditPunch("rgt") return end
    if button == "edit_punch_gtps" then showEditPunch("gtps") return end

    if button == "save_state_rgt" then
        local val = tonumber(packet:match("state_value|(.-)\n") or packet:match("state_value|(.+)"))
        if val and val >= RGT_MIN and val <= RGT_MAX then
            last.rgt_state = val
            saved:set("rgt_state", val)
            saved:save()
        end
        showRGTDialog()
        return
    end

    if button == "save_state_gtps" then
        local val = tonumber(packet:match("state_value|(.-)\n") or packet:match("state_value|(.+)"))
        if val then
            last.gtps_state = val
            saved:set("gtps_state", val)
            saved:save()
        end
        showGTPSDialog()
        return
    end

    if button == "save_punch_rgt" then
        local val = tonumber(packet:match("punch_id|(.-)\n") or packet:match("punch_id|(.+)"))
        if val then
            last.rgt_punch = val
            saved:set("rgt_punch", val)
            saved:save()
        end
        showRGTDialog()
        return
    end

    if button == "save_punch_gtps" then
        local val = tonumber(packet:match("punch_id|(.-)\n") or packet:match("punch_id|(.+)"))
        if val then
            last.gtps_punch = val
            saved:set("gtps_punch", val)
            saved:save()
        end
        showGTPSDialog()
        return
    end

    if button == "back_rgt" then showRGTDialog() return end
    if button == "back_gtps" then showGTPSDialog() return end

    -- Inventory
    if button == "check_inv_rgt" then
        showInventoryList("rgt", 1, "")
        return
    end
    if button == "check_inv_gtps" then
        showInventoryList("gtps", 1, "")
        return
    end
    if button == "inv_search" then
        showSearchDialog(invState.mode)
        return
    end
    if button == "do_search" then
        local q = packet:match("search_query|(.-)\n") or packet:match("search_query|(.+)") or ""
        q = q:match("^%s*(.-)%s*$")
        showInventoryList(invState.mode, 1, q)
        return
    end
    if button == "clear_search" then
        showInventoryList(invState.mode, 1, "")
        return
    end
    if button == "back_inv" then
        showInventoryList(invState.mode, invState.page, invState.query)
        return
    end
    if button == "inv_prev" then showInventoryList(invState.mode, invState.page - 1, invState.query) return end
    if button == "inv_next" then showInventoryList(invState.mode, invState.page + 1, invState.query) return end

    local useMode, useId = button:match("^use_(%a+)_(%d+)$")
    if useId then
        if useMode == "gtps" then
            last.gtps_punch = tonumber(useId)
            saved:set("gtps_punch", last.gtps_punch)
            saved:save()
            showGTPSDialog()
        else
            last.rgt_punch = tonumber(useId)
            saved:set("rgt_punch", last.rgt_punch)
            saved:save()
            showRGTDialog()
        end
        return
    end

    -- Punch
    if button == "do_punch_rgt" then
        if not findItem(last.rgt_punch) then
            showRGTDialog()
            return
        end
        sendPunch(pending.x, pending.y, last.rgt_state, last.rgt_punch)
        return
    end

    if button == "do_punch_gtps" then
        if not findItem(last.gtps_punch) then
            showGTPSDialog()
            return
        end
        sendPunch(pending.x, pending.y, last.gtps_state, last.gtps_punch)
        return
    end

    -- Fun Setting / Counter
    local cm = button:match("^cnt_(%a+)$")
    if cm and COUNTER_MODES[cm] then
        counterMode = cm
        saveCounter()
        showFunSetting("Disimpan: " .. COUNTER_MODES[cm])
        return
    end

    if button == "ct_edit" or button == "back_ct" then showCounterText() return end
    if button == "edit_ct_reme" then showEditCounterText("reme") return end
    if button == "edit_ct_qeme" then showEditCounterText("qeme") return end

    if button == "save_ct_reme" then
        local val = packet:match("ct_value|(.-)\n") or packet:match("ct_value|(.+)") or ""
        counterText.reme = cleanText(val, DEFAULT_TEXT.reme)
        saveCounter()
        showCounterText("Teks Reme disimpan")
        return
    end

    if button == "save_ct_qeme" then
        local val = packet:match("ct_value|(.-)\n") or packet:match("ct_value|(.+)") or ""
        counterText.qeme = cleanText(val, DEFAULT_TEXT.qeme)
        saveCounter()
        showCounterText("Teks Qeme disimpan")
        return
    end

    if button == "ct_reset" then
        counterText.reme = DEFAULT_TEXT.reme
        counterText.qeme = DEFAULT_TEXT.qeme
        saveCounter()
        showCounterText("Dikembalikan ke default")
        return
    end
end, "onSendPacket")

applyHook()

if isAllowed() then
    _sendVariant({
        v1 = "OnDialogRequest",
        v2 = [[
set_default_color|`2
add_label_with_icon|big|`wCasino Wangy V10``|left|758
add_spacer|small|
add_textbox|Script aktif.|
add_quick_exit|
add_textbox|`5script by Ivynnio (@Reyvinaldo)``|
]]
    })
end
