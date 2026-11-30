extends Label

const PickUpItemScript := preload("res://gameplay/pick_up_item.gd")


func bind(use_case: PickUpItemScript) -> void:
	use_case.item_picked.connect(_on_item_picked)


func _on_item_picked(item_id: StringName, total: int) -> void:
	text = "%s × %d" % [item_id, total]
