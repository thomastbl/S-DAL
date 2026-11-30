extends Node

const InventoryScript := preload("res://core/inventory.gd")
const PickUpItemScript := preload("res://gameplay/pick_up_item.gd")

var _pick_up: PickUpItemScript


func _ready() -> void:
	_pick_up = PickUpItemScript.new(InventoryScript.new())
