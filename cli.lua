-- Fungsi untuk mendapatkan path script
local function script_path()
    local str = debug.getinfo(2, "S").source:sub(2)
    return str:match("(.*[/%\\])") or "";
end

local baseDir = script_path()
os.execute("cd " .. baseDir)
package.path = baseDir .. "?.lua;" .. package.path

-- Parse command-line arguments
local preset = nil
for i, arg in ipairs(arg) do
    if arg == "--preset" and arg[i + 1] then
        preset = arg[i + 1]
    end
end

-- Jika preset tidak diberikan, atur default ke 'medium'
if not preset then
    preset = "Medium"
end

-- Tampilkan preset yang digunakan
print("Preset: " .. preset)

-- Menggunakan argumen kedua (misalnya, test.lua) untuk diproses
if arg[1] then
    print("Processing file: " .. arg[1])
    require("ivynnioSrc.cli")
else
    print("No script provided to process.")
end

print("Current directory after change: " .. baseDir)
