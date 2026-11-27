--!strict
-- Partagé : règles communes au serveur et au client. Aucun service propre à l'un des deux.
local Inventory = {}
Inventory.__index = Inventory

local MAX_SLOTS = 12

function Inventory.new()
	return setmetatable({ items = {}, slots = 0 }, Inventory)
end

function Inventory:add(itemId: string, quantity: number): boolean
	if quantity <= 0 then
		return false
	end
	if self.items[itemId] == nil then
		if self.slots >= MAX_SLOTS then
			return false
		end
		self.slots += 1
	end
	self.items[itemId] = self:count(itemId) + quantity
	return true
end

function Inventory:count(itemId: string): number
	return self.items[itemId] or 0
end

return Inventory
