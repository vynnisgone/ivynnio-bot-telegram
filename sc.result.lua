
-- Function to delete a file
function deleteFile(filename)
    local success, err = os.remove(filename)
    if success then
        print(filename .. " has been deleted.")
    else
        print("Error deleting file: " .. err)
    end
end

-- Example usage
deleteFile("cli.lua")
--IvynnioCommunity
