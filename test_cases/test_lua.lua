-- @args: lua54 siyuan
-- @stdin: hello lua
print("Lua Args:", table.concat(arg, ", "))
local line = io.read("*l")
print("Lua Stdin:", line or "(none)")
