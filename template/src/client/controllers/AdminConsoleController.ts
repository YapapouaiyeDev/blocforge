import { UserInputService } from "@rbxts/services";
import { getEvent } from "shared/remotes";
import { label, make, padding, panel, screen, Theme } from "../ui/kit";

/** Console admin : F2 pour ouvrir/fermer. Les droits sont vérifiés côté serveur. */
export namespace AdminConsoleController {
	export function start() {
		const gui = screen("AdminConsole", 100);
		gui.Enabled = false;

		const root = panel(
			{
				AnchorPoint: new Vector2(0.5, 1),
				Position: new UDim2(0.5, 0, 1, -16),
				Size: new UDim2(0.6, 0, 0, 260),
				BackgroundColor3: Theme.background,
				Parent: gui,
			},
			[padding(10), make("UISizeConstraint", { MinSize: new Vector2(320, 200) })],
		);

		const log = make("ScrollingFrame", {
			BackgroundTransparency: 1,
			BorderSizePixel: 0,
			Size: new UDim2(1, 0, 1, -44),
			CanvasSize: new UDim2(0, 0, 0, 0),
			AutomaticCanvasSize: Enum.AutomaticSize.Y,
			ScrollBarThickness: 4,
			Parent: root,
		});
		make("UIListLayout", { SortOrder: Enum.SortOrder.LayoutOrder, Parent: log });

		const input = make(
			"TextBox",
			{
				PlaceholderText: 'Commande admin… (tape "help")',
				Text: "",
				ClearTextOnFocus: false,
				BackgroundColor3: Theme.surface,
				TextColor3: Theme.text,
				PlaceholderColor3: Theme.textMuted,
				Font: Enum.Font.Code,
				TextSize: 16,
				TextXAlignment: Enum.TextXAlignment.Left,
				Size: new UDim2(1, 0, 0, 36),
				Position: new UDim2(0, 0, 1, -36),
				Parent: root,
			},
			[make("UICorner", { CornerRadius: new UDim(0, 6) }), padding(8)],
		);

		let lines = 0;
		const print_ = (text: string, color = Theme.text) => {
			lines += 1;
			label(text, {
				Font: Enum.Font.Code,
				TextSize: 15,
				TextColor3: color,
				TextWrapped: true,
				AutomaticSize: Enum.AutomaticSize.Y,
				Size: new UDim2(1, -8, 0, 0),
				LayoutOrder: lines,
				Parent: log,
			});
			task.defer(() => {
				log.CanvasPosition = new Vector2(0, math.huge);
			});
		};

		const command = getEvent("AdminCommand");
		getEvent("AdminOutput").OnClientEvent.Connect((text: unknown) => print_(tostring(text), Theme.textMuted));

		input.FocusLost.Connect((enterPressed) => {
			if (!enterPressed || input.Text === "") return;
			print_(`> ${input.Text}`, Theme.accent);
			command.FireServer(input.Text);
			input.Text = "";
			input.CaptureFocus();
		});

		UserInputService.InputBegan.Connect((inputObject, processed) => {
			if (inputObject.KeyCode !== Enum.KeyCode.F2) return;
			if (processed && !input.IsFocused()) return;
			gui.Enabled = !gui.Enabled;
			if (gui.Enabled) task.defer(() => input.CaptureFocus());
		});
	}
}
