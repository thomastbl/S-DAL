using Game.Core;
using Game.Gameplay;
using Game.UI;
using UnityEngine;

/// <summary>Racine de composition : seul endroit qui assemble les couches.</summary>
public sealed class Bootstrap : MonoBehaviour
{
    [SerializeField] private Hud hud;

    private void Awake()
    {
        var pickUp = new PickUpItem(new Inventory());
        hud.Bind(pickUp);
    }
}
