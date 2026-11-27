--!strict
-- Serveur : fait autorité. Toute action demandée par un client est validée ici.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Players = game:GetService("Players")

local Inventory = require(ReplicatedStorage.Shared.Inventory)

local inventories = {}

Players.PlayerAdded:Connect(function(player)
	inventories[player] = Inventory.new()
end)

Players.PlayerRemoving:Connect(function(player)
	inventories[player] = nil
end)
