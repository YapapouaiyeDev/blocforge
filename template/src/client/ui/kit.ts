import { Players, TweenService } from "@rbxts/services";

/**
 * Fondation d'interface : thème + petits constructeurs réutilisables.
 * Toutes les UI du jeu passent par ici pour rester cohérentes.
 */
export const Theme = {
	background: Color3.fromRGB(18, 20, 28),
	surface: Color3.fromRGB(30, 33, 45),
	surfaceAlt: Color3.fromRGB(42, 46, 62),
	text: Color3.fromRGB(240, 242, 250),
	textMuted: Color3.fromRGB(160, 166, 190),
	accent: Color3.fromRGB(255, 176, 32),
	info: Color3.fromRGB(80, 150, 255),
	success: Color3.fromRGB(70, 200, 120),
	warning: Color3.fromRGB(255, 176, 32),
	error: Color3.fromRGB(240, 80, 80),
	font: Enum.Font.GothamMedium,
	fontBold: Enum.Font.GothamBold,
	corner: new UDim(0, 10),
};

type Props<T extends Instance> = Partial<WritableInstanceProperties<T>>;

export function make<T extends keyof CreatableInstances>(
	className: T,
	props: Props<CreatableInstances[T]> = {},
	children: Instance[] = [],
): CreatableInstances[T] {
	const instance = new Instance(className);
	for (const [key, value] of pairs(props as Record<string, unknown>)) {
		(instance as unknown as Record<string, unknown>)[key] = value;
	}
	for (const child of children) child.Parent = instance;
	return instance;
}

export function screen(name: string, displayOrder = 0) {
	const playerGui = Players.LocalPlayer.WaitForChild("PlayerGui") as PlayerGui;
	return make("ScreenGui", {
		Name: name,
		ResetOnSpawn: false,
		IgnoreGuiInset: false,
		ZIndexBehavior: Enum.ZIndexBehavior.Sibling,
		DisplayOrder: displayOrder,
		Parent: playerGui,
	});
}

export function corner(radius = Theme.corner) {
	return make("UICorner", { CornerRadius: radius });
}

export function padding(px: number) {
	const u = new UDim(0, px);
	return make("UIPadding", { PaddingTop: u, PaddingBottom: u, PaddingLeft: u, PaddingRight: u });
}

export function stroke(color = Theme.surfaceAlt, thickness = 1) {
	return make("UIStroke", { Color: color, Thickness: thickness, ApplyStrokeMode: Enum.ApplyStrokeMode.Border });
}

export function panel(props: Props<Frame> = {}, children: Instance[] = []) {
	return make(
		"Frame",
		{ BackgroundColor3: Theme.surface, BorderSizePixel: 0, ...props },
		[corner(), stroke(), ...children],
	);
}

export function label(text: string, props: Props<TextLabel> = {}) {
	return make("TextLabel", {
		Text: text,
		BackgroundTransparency: 1,
		TextColor3: Theme.text,
		Font: Theme.font,
		TextScaled: false,
		TextSize: 18,
		Size: new UDim2(1, 0, 0, 24),
		TextXAlignment: Enum.TextXAlignment.Left,
		...props,
	});
}

export function button(text: string, onClick: () => void, props: Props<TextButton> = {}) {
	const btn = make(
		"TextButton",
		{
			Text: text,
			AutoButtonColor: true,
			BackgroundColor3: Theme.accent,
			TextColor3: Theme.background,
			Font: Theme.fontBold,
			TextSize: 18,
			Size: new UDim2(0, 160, 0, 44),
			BorderSizePixel: 0,
			...props,
		},
		[corner()],
	);
	btn.Activated.Connect(onClick);
	return btn;
}

export function tween<T extends Instance>(instance: T, seconds: number, goal: Props<T>) {
	const t = TweenService.Create(
		instance,
		new TweenInfo(seconds, Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
		goal as never,
	);
	t.Play();
	return t;
}
