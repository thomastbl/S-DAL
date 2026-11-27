using System.Collections.Generic;

namespace Game.Core
{
    /// <summary>Cœur : règles pures du jeu. Aucun MonoBehaviour, aucun appel au moteur.</summary>
    public sealed class Inventory
    {
        public const int MaxSlots = 12;
        private readonly Dictionary<string, int> items = new Dictionary<string, int>();

        public bool Add(string itemId, int quantity)
        {
            if (quantity <= 0)
            {
                return false;
            }
            if (!items.ContainsKey(itemId) && items.Count >= MaxSlots)
            {
                return false;
            }
            items[itemId] = Count(itemId) + quantity;
            return true;
        }

        public int Count(string itemId)
        {
            return items.TryGetValue(itemId, out var quantity) ? quantity : 0;
        }
    }
}
