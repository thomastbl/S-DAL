--!strict
-- Client : interface et entrées. Ne fait jamais autorité.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Inventory = require(ReplicatedStorage.Shared.Inventory)

local preview = Inventory.new()
preview:add("demo", 1)
