import { GameConfig } from "shared/config";
import { label, make, padding, panel, screen, Theme } from "../ui/kit";
import { DataController } from "./DataController";

/** HUD principal : affiche la monnaie du joueur. */
export namespace HudController {
	export function start() {
		const gui = screen("Hud", 10);
		const box = panel(
			{
				Name: "Currency",
				AnchorPoint: new Vector2(1, 0),
				Position: new UDim2(1, -12, 0, 12),
				Size: new UDim2(0, 180, 0, 48),
				Parent: gui,
			},
			[padding(10)],
		);
		const value = label(`0 ${GameConfig.currencyName}`, {
			Font: Theme.fontBold,
			TextSize: 22,
			TextColor3: Theme.accent,
			Size: new UDim2(1, 0, 1, 0),
			TextXAlignment: Enum.TextXAlignment.Center,
			Parent: box,
		});
		make("UISizeConstraint", { MinSize: new Vector2(140, 40), Parent: box });

		DataController.observe((data) => {
			value.Text = `${data.currency} ${GameConfig.currencyName}`;
		});
	}
}
