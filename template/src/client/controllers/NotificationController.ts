import { getEvent, NotifyKind } from "shared/remotes";
import { label, make, padding, panel, screen, Theme, tween } from "../ui/kit";

/** Affiche les notifications (toasts) envoyées par le serveur ou le client. */
const colors: Record<NotifyKind, Color3> = {
	info: Theme.info,
	success: Theme.success,
	warning: Theme.warning,
	error: Theme.error,
};

let container: Frame | undefined;

function getContainer() {
	if (container) return container;
	const gui = screen("Notifications", 50);
	container = make("Frame", {
		Name: "Stack",
		BackgroundTransparency: 1,
		AnchorPoint: new Vector2(0.5, 0),
		Position: new UDim2(0.5, 0, 0, 12),
		Size: new UDim2(0, 360, 1, -24),
		Parent: gui,
	});
	make("UIListLayout", {
		Padding: new UDim(0, 8),
		HorizontalAlignment: Enum.HorizontalAlignment.Center,
		SortOrder: Enum.SortOrder.LayoutOrder,
		Parent: container,
	});
	return container;
}

let order = 0;

export namespace NotificationController {
	export function show(text: string, kind: NotifyKind = "info", duration = 4) {
		order += 1;
		const toast = panel(
			{
				Size: new UDim2(1, 0, 0, 0),
				AutomaticSize: Enum.AutomaticSize.Y,
				BackgroundTransparency: 1,
				LayoutOrder: order,
				Parent: getContainer(),
			},
			[
				padding(12),
				make("Frame", {
					Name: "Bar",
					BackgroundColor3: colors[kind],
					BorderSizePixel: 0,
					Size: new UDim2(0, 4, 1, 0),
					Position: new UDim2(0, -8, 0, 0),
				}),
				label(text, {
					TextWrapped: true,
					AutomaticSize: Enum.AutomaticSize.Y,
					Size: new UDim2(1, 0, 0, 0),
					TextTransparency: 1,
				}),
			],
		);
		tween(toast, 0.2, { BackgroundTransparency: 0.05 });
		const text_ = toast.FindFirstChildOfClass("TextLabel")!;
		tween(text_, 0.2, { TextTransparency: 0 });
		task.delay(duration, () => {
			tween(toast, 0.3, { BackgroundTransparency: 1 });
			tween(text_, 0.3, { TextTransparency: 1 }).Completed.Wait();
			toast.Destroy();
		});
	}

	export function start() {
		getEvent("Notify").OnClientEvent.Connect((text: unknown, kind: unknown, duration: unknown) => {
			show(tostring(text), (kind as NotifyKind) ?? "info", (duration as number) ?? 4);
		});
	}
}
