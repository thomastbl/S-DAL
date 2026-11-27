class_name PickUpItem
extends RefCounted
## Système de jeu : orchestre les règles. Ne connaît pas l'interface.

signal item_picked(item_id: StringName, total: int)

const InventoryScript := preload("res://core/inventory.gd")

var _inventory: InventoryScript


func _init(inventory: InventoryScript) -> void:
	_inventory = inventory


func execute(item_id: StringName, quantity: int) -> bool:
	var added := _inventory.add(item_id, quantity)
	if added:
		item_picked.emit(item_id, _inventory.count(item_id))
	return added
