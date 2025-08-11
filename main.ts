import {
	App,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	Notice,
	Modal,
	moment,
} from "obsidian";

interface ScheduledNote {
	id: string;
	path: string;
	scheduleType: "daily" | "weekly" | "monthly" | "weekday" | "custom";
	// For weekday scheduling
	day?: string;
	// For weekly scheduling
	weeklyDay?: string;
	// For monthly scheduling
	monthlyDay?: number; // 1-31, day of month
	// For custom interval
	intervalDays?: number;
	startDate?: string; // ISO date string
	// Common properties
	lastOpened?: string; // ISO date string
	enabled: boolean;
}

interface SchedulerSettings {
	scheduledNotes: ScheduledNote[];
}

const DEFAULT_SETTINGS: SchedulerSettings = {
	scheduledNotes: [],
};

export default class DailyNoteScheduler extends Plugin {
	settings: SchedulerSettings;

	async onload() {
		await this.loadSettings();

		this.addCommand({
			id: "add-note-to-schedule",
			name: "Add current note to schedule",
			checkCallback: (checking) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						this.promptScheduleAndAdd(activeFile);
					}
					return true;
				}
				return false;
			},
		});

		this.addCommand({
			id: "open-scheduled-note",
			name: "Open scheduled notes for today",
			callback: () => {
				setTimeout(() => {
					this.openScheduledNotes();
				}, 100);
			},
		});

		this.addSettingTab(new SchedulerSettingTab(this.app, this));

		// On startup, open notes for today if they exist
		this.app.workspace.onLayoutReady(() => {
			setTimeout(() => {
				this.openScheduledNotes();
			}, 100);
		});
	}

	private async openScheduledNotes() {
		const today = moment();
		const todayString = today.format("YYYY-MM-DD");

		console.log(`Looking for scheduled notes for ${todayString}`);
		console.log("Available scheduled notes:", this.settings.scheduledNotes);

		const schedulesToOpen = this.settings.scheduledNotes.filter(
			(note) => note.enabled && this.shouldOpenToday(note, today)
		);

		if (schedulesToOpen.length === 0) {
			console.log("No scheduled notes found for today");
			return;
		}

		let openedCount = 0;
		schedulesToOpen.forEach(async (scheduled) => {
			const file = this.app.vault.getAbstractFileByPath(scheduled.path);

			if (file instanceof TFile) {
				console.log(`Opening scheduled file: ${scheduled.path}`);
				// Open in new tab if multiple files, otherwise current tab
				const leaf =
					openedCount === 0
						? this.app.workspace.getLeaf(false)
						: this.app.workspace.getLeaf(true);

				await leaf.openFile(file);

				// Update last opened date
				scheduled.lastOpened = todayString;
				openedCount++;
			} else {
				console.log(`Scheduled file not found: ${scheduled.path}`);
				new Notice(`Scheduled note not found: ${scheduled.path}`);
			}
		});

		if (openedCount > 0) {
			await this.saveSettings();
			new Notice(
				`Opened ${openedCount} scheduled note${
					openedCount > 1 ? "s" : ""
				} for today`
			);
		}
	}

	private shouldOpenToday(
		note: ScheduledNote,
		today: moment.Moment
	): boolean {
		const todayString = today.format("YYYY-MM-DD");

		// Don't open if already opened today
		if (note.lastOpened === todayString) {
			return false;
		}

		switch (note.scheduleType) {
			case "daily":
				return true;

			case "weekday":
				const todayWeekday = today.format("dddd");
				return note.day === todayWeekday;

			case "weekly":
				const weeklyDay = today.format("dddd");
				return note.weeklyDay === weeklyDay;

			case "monthly":
				const dayOfMonth = today.date();
				return note.monthlyDay === dayOfMonth;

			case "custom":
				if (!note.startDate || !note.intervalDays) return false;

				const startDate = moment(note.startDate);
				const daysSinceStart = today.diff(startDate, "days");

				// Only open on or after start date
				if (daysSinceStart < 0) return false;

				// Check if today is an interval day
				return daysSinceStart % note.intervalDays === 0;

			default:
				return false;
		}
	}

	async promptScheduleAndAdd(file: TFile) {
		const scheduleType = await this.selectScheduleTypePrompt();
		if (!scheduleType) return;

		const scheduleConfig = await this.getScheduleConfig(scheduleType);
		if (!scheduleConfig) return;

		// Remove any existing schedule for this file
		this.settings.scheduledNotes = this.settings.scheduledNotes.filter(
			(n) => n.path !== file.path
		);

		// Create new scheduled note
		const newSchedule: ScheduledNote = {
			id: this.generateId(),
			path: file.path,
			scheduleType,
			enabled: true,
			...scheduleConfig,
		};

		this.settings.scheduledNotes.push(newSchedule);
		await this.saveSettings();

		const description = this.getScheduleDescription(newSchedule);
		new Notice(`Scheduled "${file.basename}" ${description}`);
	}

	private generateId(): string {
		return Date.now().toString(36) + Math.random().toString(36).substr(2);
	}

	getScheduleDescription(note: ScheduledNote): string {
		switch (note.scheduleType) {
			case "daily":
				return "to open daily";
			case "weekday":
				return `to open every ${note.day}`;
			case "weekly":
				return `to open weekly on ${note.weeklyDay}`;
			case "monthly":
				return `to open monthly on day ${note.monthlyDay}`;
			case "custom":
				return `to open every ${note.intervalDays} days`;
			default:
				return "";
		}
	}

	async selectScheduleTypePrompt(): Promise<string | null> {
		return new Promise((resolve) => {
			const modal = new ScheduleTypeModal(this.app, (type) => {
				resolve(type);
			});
			modal.open();
		});
	}

	async getScheduleConfig(scheduleType: string): Promise<any> {
		switch (scheduleType) {
			case "daily":
				return {};

			case "weekday":
				const day = await this.selectDayPrompt();
				return day ? { day } : null;

			case "weekly":
				const weeklyDay = await this.selectDayPrompt();
				return weeklyDay ? { weeklyDay } : null;

			case "monthly":
				const monthlyDay = await this.selectMonthlyDayPrompt();
				return monthlyDay ? { monthlyDay } : null;

			case "custom":
				const customConfig = await this.selectCustomIntervalPrompt();
				return customConfig;

			default:
				return null;
		}
	}

	async selectDayPrompt(): Promise<string | null> {
		const days = [
			"Monday",
			"Tuesday",
			"Wednesday",
			"Thursday",
			"Friday",
			"Saturday",
			"Sunday",
		];
		return new Promise((resolve) => {
			const modal = new DaySelectModal(this.app, days, (day) => {
				resolve(day);
			});
			modal.open();
		});
	}

	async selectMonthlyDayPrompt(): Promise<number | null> {
		return new Promise((resolve) => {
			const modal = new MonthlyDayModal(this.app, (day) => {
				resolve(day);
			});
			modal.open();
		});
	}

	async selectCustomIntervalPrompt(): Promise<any> {
		return new Promise((resolve) => {
			const modal = new CustomIntervalModal(this.app, (config) => {
				resolve(config);
			});
			modal.open();
		});
	}

	onunload() {}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData()
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class SchedulerSettingTab extends PluginSettingTab {
	plugin: DailyNoteScheduler;

	constructor(app: App, plugin: DailyNoteScheduler) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "Scheduled Notes" });

		if (this.plugin.settings.scheduledNotes.length === 0) {
			containerEl.createEl("p", {
				text: "No scheduled notes yet. Use the command palette to add the current note to a schedule.",
			});
		}

		this.plugin.settings.scheduledNotes.forEach((note) => {
			const description = this.plugin.getScheduleDescription(note);

			new Setting(containerEl)
				.setName(`${note.path}`)
				.setDesc(
					`${description} (${note.enabled ? "Enabled" : "Disabled"})`
				)
				.addToggle((toggle) =>
					toggle.setValue(note.enabled).onChange(async (value) => {
						note.enabled = value;
						await this.plugin.saveSettings();
						this.display();
					})
				)
				.addButton((btn) =>
					btn.setButtonText("Remove").onClick(async () => {
						this.plugin.settings.scheduledNotes =
							this.plugin.settings.scheduledNotes.filter(
								(n) => n.id !== note.id
							);
						await this.plugin.saveSettings();
						this.display();
						new Notice(`Removed scheduled note`);
					})
				)
				.addButton((btn) =>
					btn.setButtonText("Open").onClick(async () => {
						const file =
							this.plugin.app.vault.getAbstractFileByPath(
								note.path
							);
						if (file instanceof TFile) {
							this.plugin.app.workspace
								.getLeaf(false)
								.openFile(file);
							new Notice(`Opened ${file.basename}`);
						}
					})
				);
		});

		// Test button
		new Setting(containerEl)
			.setName("Test today's schedule")
			.setDesc("Manually open today's scheduled notes.")
			.addButton((btn) =>
				btn.setButtonText("Open today's notes").onClick(() => {
					(this.plugin as any).openScheduledNotes();
				})
			);
	}
}

class ScheduleTypeModal extends Modal {
	onSelect: (type: string | null) => void;

	constructor(app: App, onSelect: (type: string | null) => void) {
		super(app);
		this.onSelect = onSelect;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Select schedule type" });

		const options = [
			{
				type: "daily",
				name: "Every Day",
				desc: "Open this note every day",
			},
			{
				type: "weekday",
				name: "Specific Weekday",
				desc: "Open on a specific day of the week",
			},
			{
				type: "weekly",
				name: "Weekly",
				desc: "Open once per week on a specific day",
			},
			{
				type: "monthly",
				name: "Monthly",
				desc: "Open once per month on a specific day",
			},
			{
				type: "custom",
				name: "Custom Interval",
				desc: "Open every X days",
			},
		];

		const buttonContainer = contentEl.createDiv();
		buttonContainer.style.display = "flex";
		buttonContainer.style.flexDirection = "column";
		buttonContainer.style.gap = "8px";
		buttonContainer.style.marginTop = "16px";

		options.forEach((option) => {
			const optionDiv = buttonContainer.createDiv();
			optionDiv.style.border =
				"1px solid var(--background-modifier-border)";
			optionDiv.style.borderRadius = "4px";
			optionDiv.style.padding = "12px";
			optionDiv.style.cursor = "pointer";
			optionDiv.style.transition = "background-color 0.2s";

			optionDiv.addEventListener("mouseenter", () => {
				optionDiv.style.backgroundColor =
					"var(--background-modifier-hover)";
			});
			optionDiv.addEventListener("mouseleave", () => {
				optionDiv.style.backgroundColor = "transparent";
			});

			const title = optionDiv.createEl("div", { text: option.name });
			title.style.fontWeight = "bold";
			title.style.marginBottom = "4px";

			const desc = optionDiv.createEl("div", { text: option.desc });
			desc.style.fontSize = "0.9em";
			desc.style.color = "var(--text-muted)";

			optionDiv.onclick = () => {
				this.close();
				this.onSelect(option.type);
			};
		});

		const cancelBtn = buttonContainer.createEl("button", {
			text: "Cancel",
		});
		cancelBtn.style.padding = "8px 16px";
		cancelBtn.style.backgroundColor = "#dc3545";
		cancelBtn.style.color = "white";
		cancelBtn.style.marginTop = "8px";
		cancelBtn.onclick = () => {
			this.close();
			this.onSelect(null);
		};
	}

	onClose() {
		this.contentEl.empty();
	}
}

class DaySelectModal extends Modal {
	days: string[];
	onSelect: (day: string | null) => void;

	constructor(
		app: App,
		days: string[],
		onSelect: (day: string | null) => void
	) {
		super(app);
		this.days = days;
		this.onSelect = onSelect;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Select a day" });

		const buttonContainer = contentEl.createDiv();
		buttonContainer.style.display = "flex";
		buttonContainer.style.flexDirection = "column";
		buttonContainer.style.gap = "8px";
		buttonContainer.style.marginTop = "16px";

		this.days.forEach((day) => {
			const btn = buttonContainer.createEl("button", { text: day });
			btn.style.padding = "8px 16px";
			btn.onclick = () => {
				this.close();
				this.onSelect(day);
			};
		});

		const cancelBtn = buttonContainer.createEl("button", {
			text: "Cancel",
		});
		cancelBtn.style.padding = "8px 16px";
		cancelBtn.style.backgroundColor = "#dc3545";
		cancelBtn.style.color = "white";
		cancelBtn.onclick = () => {
			this.close();
			this.onSelect(null);
		};
	}

	onClose() {
		this.contentEl.empty();
	}
}

class MonthlyDayModal extends Modal {
	onSelect: (day: number | null) => void;

	constructor(app: App, onSelect: (day: number | null) => void) {
		super(app);
		this.onSelect = onSelect;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Select day of month (1-31)" });

		const inputContainer = contentEl.createDiv();
		inputContainer.style.marginTop = "16px";
		inputContainer.style.marginBottom = "16px";

		const input = inputContainer.createEl("input");
		input.type = "number";
		input.min = "1";
		input.max = "31";
		input.placeholder = "Enter day (1-31)";
		input.style.width = "100%";
		input.style.padding = "8px";
		input.focus();

		const buttonContainer = contentEl.createDiv();
		buttonContainer.style.display = "flex";
		buttonContainer.style.gap = "8px";

		const confirmBtn = buttonContainer.createEl("button", {
			text: "Confirm",
		});
		confirmBtn.style.padding = "8px 16px";
		confirmBtn.style.backgroundColor = "#007acc";
		confirmBtn.style.color = "white";
		confirmBtn.onclick = () => {
			const day = parseInt(input.value);
			if (day >= 1 && day <= 31) {
				this.close();
				this.onSelect(day);
			} else {
				new Notice("Please enter a valid day between 1 and 31");
			}
		};

		const cancelBtn = buttonContainer.createEl("button", {
			text: "Cancel",
		});
		cancelBtn.style.padding = "8px 16px";
		cancelBtn.style.backgroundColor = "#dc3545";
		cancelBtn.style.color = "white";
		cancelBtn.onclick = () => {
			this.close();
			this.onSelect(null);
		};

		input.addEventListener("keypress", (e) => {
			if (e.key === "Enter") {
				confirmBtn.click();
			}
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

class CustomIntervalModal extends Modal {
	onSelect: (config: any) => void;

	constructor(app: App, onSelect: (config: any) => void) {
		super(app);
		this.onSelect = onSelect;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Custom Interval Schedule" });

		const form = contentEl.createDiv();
		form.style.marginTop = "16px";

		// Interval days input
		const intervalLabel = form.createEl("label", {
			text: "Repeat every X days:",
		});
		intervalLabel.style.display = "block";
		intervalLabel.style.marginBottom = "4px";

		const intervalInput = form.createEl("input");
		intervalInput.type = "number";
		intervalInput.min = "1";
		intervalInput.placeholder = "Enter number of days";
		intervalInput.style.width = "100%";
		intervalInput.style.padding = "8px";
		intervalInput.style.marginBottom = "16px";

		// Start date input
		const startLabel = form.createEl("label", { text: "Start date:" });
		startLabel.style.display = "block";
		startLabel.style.marginBottom = "4px";

		const startInput = form.createEl("input");
		startInput.type = "date";
		startInput.value = moment().format("YYYY-MM-DD");
		startInput.style.width = "100%";
		startInput.style.padding = "8px";
		startInput.style.marginBottom = "16px";

		const buttonContainer = form.createDiv();
		buttonContainer.style.display = "flex";
		buttonContainer.style.gap = "8px";

		const confirmBtn = buttonContainer.createEl("button", {
			text: "Confirm",
		});
		confirmBtn.style.padding = "8px 16px";
		confirmBtn.style.backgroundColor = "#007acc";
		confirmBtn.style.color = "white";
		confirmBtn.onclick = () => {
			const intervalDays = parseInt(intervalInput.value);
			const startDate = startInput.value;

			if (intervalDays >= 1 && startDate) {
				this.close();
				this.onSelect({
					intervalDays,
					startDate,
				});
			} else {
				new Notice("Please enter valid interval days and start date");
			}
		};

		const cancelBtn = buttonContainer.createEl("button", {
			text: "Cancel",
		});
		cancelBtn.style.padding = "8px 16px";
		cancelBtn.style.backgroundColor = "#dc3545";
		cancelBtn.style.color = "white";
		cancelBtn.onclick = () => {
			this.close();
			this.onSelect(null);
		};

		intervalInput.focus();
	}

	onClose() {
		this.contentEl.empty();
	}
}
