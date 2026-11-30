using System;
using Game.Core;

namespace Game.Gameplay
{
    public sealed class PickUpItem
    {
        private readonly Inventory inventory;

        public event Action<string, int> ItemPicked;

        public PickUpItem(Inventory inventory)
        {
            this.inventory = inventory;
        }

        public bool Execute(string itemId, int quantity)
        {
            var added = inventory.Add(itemId, quantity);
            if (added)
            {
                ItemPicked?.Invoke(itemId, inventory.Count(itemId));
            }
            return added;
        }
    }
}
