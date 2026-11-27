class_name Inventory
extends RefCounted
## Cœur : règles pures du jeu. Aucune scène, aucun nœud, aucune entrée/sortie.

const MAX_SLOTS := 12

var _items: Dictionary = {}


func add(item_id: StringName, quantity: int) -> bool:
	if quantity <= 0:
		return false
	if not _items.has(item_id) and _items.size() >= MAX_SLOTS:
		return false
	_items[item_id] = _items.get(item_id, 0) + quantity
	return true


func count(item_id: StringName) -> int:
	return _items.get(item_id, 0)
