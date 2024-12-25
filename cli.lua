local function script_path()
    local str = debug.getinfo(2, "S").source:sub(2)
    return str:match("(.*[/%\\])") or "";
end
local baseDir = script_path()
os.execute("cd " .. baseDir)
package.path = baseDir .. "?.lua;" .. package.path
require("ivynnioSrc.cli")
print("Current directory after change: " .. baseDir)
--a
