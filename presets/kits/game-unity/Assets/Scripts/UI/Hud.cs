using Game.Gameplay;
using UnityEngine;
using UnityEngine.UI;

namespace Game.UI
{
    /// <summary>Interface : affiche l'état, relaie les actions du joueur vers les systèmes de jeu.</summary>
    public sealed class Hud : MonoBehaviour
    {
        [SerializeField] private Text label;

        public void Bind(PickUpItem pickUp)
        {
            pickUp.ItemPicked += OnItemPicked;
        }

        private void OnItemPicked(string itemId, int total)
        {
            label.text = $"{itemId} × {total}";
        }
    }
}
