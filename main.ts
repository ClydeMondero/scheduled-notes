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
	scheduleType: "daily" | "weekly" | "monthly" | "custom"; // Simplified: 'weekday' merged into 'weekly'
	// For weekly scheduling (covers what was 'weekday' too)
	weeklyDay?: string; // e.g., "Monday", "Tuesday"
	// For monthly scheduling
	monthlyDay?: number; // 1-31, day of month
	// For custom interval
	intervalDays?: number;
	startDate?: string; // ISO date string
	// Common properties
	lastOpened?: string; // ISO date string - tracks when it was last opened by the plugin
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

		// Command to add current note to schedule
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

		// Command to open all *eligible* scheduled notes for today, regardless of whether they were opened before
		this.addCommand({
			id: "open-scheduled-note-today",
			name: "Open eligible scheduled notes for today",
			callback: () => {
				// Use a short delay to ensure UI is ready, though onLayoutReady handles most cases
				setTimeout(() => {
					this.openEligibleScheduledNotes();
				}, 100);
			},
		});

		this.addSettingTab(new SchedulerSettingTab(this.app, this));

		// On startup, open notes for today if they exist.
		// This runs after the layout is generally ready, ideal for initial checks.
		this.app.workspace.onLayoutReady(() => {
			// A small timeout can still be beneficial for ensuring all other plugins and UI elements
			// are fully loaded and rendered before attempting to open files, preventing potential conflicts.
			setTimeout(() => {
				this.openScheduledNotesOnStartup();
			}, 500); // Increased timeout slightly for robustness
		});
	}

	/**
	 * Opens scheduled notes on startup, respecting the 'lastOpened' flag
	 * to prevent reopening notes that were already opened by the plugin today.
	 */
	private async openScheduledNotesOnStartup() {
		const today = moment();
		const todayString = today.format("YYYY-MM-DD");

		console.log(
			`[Scheduler] Checking for notes to open on startup for ${todayString}`
		);

		const schedulesToOpen = this.settings.scheduledNotes.filter(
			(note) =>
				note.enabled &&
				this.isDueToOpen(note, today) &&
				note.lastOpened !== todayString
		);

		if (schedulesToOpen.length === 0) {
			console.log(
				"[Scheduler] No new scheduled notes found for startup today."
			);
			return;
		}

		let openedCount = 0;
		for (const scheduled of schedulesToOpen) {
			const file = this.app.vault.getAbstractFileByPath(scheduled.path);

			if (file instanceof TFile) {
				console.log(
					`[Scheduler] Opening scheduled file on startup: ${scheduled.path}`
				);
				// Open in new tab if multiple files, otherwise current tab
				const leaf =
					openedCount === 0
						? this.app.workspace.getLeaf(false) // Use current active leaf for the first note
						: this.app.workspace.getLeaf(true); // Create new leaf for subsequent notes

				await leaf.openFile(file);

				// Update last opened date only if successfully opened
				scheduled.lastOpened = todayString;
				openedCount++;
			} else {
				console.warn(
					`[Scheduler] Scheduled file not found: ${scheduled.path}`
				);
				new Notice(`Scheduled note not found: ${scheduled.path}`);
			}
		}

		if (openedCount > 0) {
			await this.saveSettings();
			new Notice(
				`Opened ${openedCount} new scheduled note${
					openedCount > 1 ? "s" : ""
				} for today.`
			);
		}
	}

	/**
	 * Opens all eligible scheduled notes for today via manual command,
	 * overriding the 'lastOpened' flag.
	 */
	public async openEligibleScheduledNotes() {
		const today = moment();
		const todayString = today.format("YYYY-MM-DD");

		console.log(
			`[Scheduler] Opening all eligible scheduled notes via command for ${todayString}`
		);

		const schedulesToOpen = this.settings.scheduledNotes.filter(
			(note) => note.enabled && this.isDueToOpen(note, today)
		);

		if (schedulesToOpen.length === 0) {
			new Notice("No scheduled notes are due today.");
			console.log(
				"[Scheduler] No scheduled notes found for today via command."
			);
			return;
		}

		let openedCount = 0;
		for (const scheduled of schedulesToOpen) {
			const file = this.app.vault.getAbstractFileByPath(scheduled.path);

			if (file instanceof TFile) {
				console.log(
					`[Scheduler] Opening scheduled file via command: ${scheduled.path}`
				);
				// Open in new tab if multiple files, otherwise current tab
				const leaf =
					openedCount === 0
						? this.app.workspace.getLeaf(false)
						: this.app.workspace.getLeaf(true);

				await leaf.openFile(file);

				// Update last opened date (even if manually opened multiple times)
				scheduled.lastOpened = todayString;
				openedCount++;
			} else {
				console.warn(
					`[Scheduler] Scheduled file not found: ${scheduled.path}`
				);
				new Notice(`Scheduled note not found: ${scheduled.path}`);
			}
		}

		if (openedCount > 0) {
			await this.saveSettings(); // Save updated lastOpened dates
			new Notice(
				`Opened ${openedCount} scheduled note${
					openedCount > 1 ? "s" : ""
				} for today.`
			);
		}
	}

	/**
	 * Determines if a note is due to be opened today based on its schedule type.
	 * This method does NOT consider the 'lastOpened' property.
	 */
	private isDueToOpen(note: ScheduledNote, today: moment.Moment): boolean {
		switch (note.scheduleType) {
			case "daily":
				return true;

			case "weekly": // Covers both previous 'weekday' and 'weekly'
				const todayWeekday = today.format("dddd"); // e.g., "Monday"
				return note.weeklyDay === todayWeekday;

			case "monthly":
				const dayOfMonth = today.date();
				return note.monthlyDay === dayOfMonth;

			case "custom":
				if (!note.startDate || !note.intervalDays) return false;

				const startDate = moment(note.startDate);
				// Ensure startDate is not in the future relative to today
				if (today.isBefore(startDate, "day")) return false;

				const daysSinceStart = today.diff(startDate, "days");
				return daysSinceStart % note.intervalDays === 0;

			default:
				return false;
		}
	}

	async promptScheduleAndAdd(file: TFile) {
		// Prevent adding the same note multiple times if it's already scheduled
		if (this.settings.scheduledNotes.some((n) => n.path === file.path)) {
			new Notice(
				`"${file.basename}" is already scheduled. Modify it in settings.`
			);
			return;
		}

		const scheduleType = await this.selectScheduleTypePrompt();
		if (!scheduleType) {
			new Notice("Schedule creation cancelled.");
			return;
		}

		const scheduleConfig = await this.getScheduleConfig(scheduleType);
		if (!scheduleConfig) {
			new Notice("Schedule configuration cancelled.");
			return;
		}

		// Create new scheduled note
		const newSchedule: ScheduledNote = {
			id: this.generateId(),
			path: file.path,
			scheduleType: scheduleType as any, // Type assertion due to merged 'weekday'
			enabled: true,
			...scheduleConfig,
			lastOpened: undefined, // Ensure lastOpened is reset for a new schedule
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
			case "weekly":
				return `to open weekly on ${note.weeklyDay}`;
			case "monthly":
				return `to open monthly on day ${note.monthlyDay}`;
			case "custom":
				return `to open every ${note.intervalDays} days (starting ${note.startDate})`;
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

			case "weekly": // Handles both previous 'weekday' and 'weekly' logic
				const day = await this.selectDayPrompt();
				return day ? { weeklyDay: day } : null;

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

	onunload() {
		console.log("Daily Note Scheduler Plugin unloaded.");
	}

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

// -----------------------------------------------------------
// Setting Tab
// -----------------------------------------------------------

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
				text: "No scheduled notes yet. Use the command palette to add the current note to a schedule, or manually open today's notes using the button below.",
			});
		}

		this.plugin.settings.scheduledNotes.forEach((note) => {
			const description = this.plugin.getScheduleDescription(note);

			new Setting(containerEl)
				.setName(
					this.app.metadataCache.getFirstLinkpathDest(note.path, "")
						?.basename || note.path
				)
				.setDesc(
					`${description} (Last opened: ${
						note.lastOpened || "Never"
					}) - ${note.enabled ? "Enabled" : "Disabled"}`
				)
				.addToggle((toggle) =>
					toggle.setValue(note.enabled).onChange(async (value) => {
						note.enabled = value;
						await this.plugin.saveSettings();
						this.display(); // Refresh settings tab to show updated status
					})
				)
				.addButton((btn) =>
					btn
						.setButtonText("Remove")
						.setIcon("trash")
						.onClick(async () => {
							new Notice(
								`Removing "${
									this.app.metadataCache.getFirstLinkpathDest(
										note.path,
										""
									)?.basename || note.path
								}"...`
							);
							this.plugin.settings.scheduledNotes =
								this.plugin.settings.scheduledNotes.filter(
									(n) => n.id !== note.id
								);
							await this.plugin.saveSettings();
							this.display(); // Refresh settings tab
							new Notice(`Removed scheduled note`);
						})
				)
				.addButton((btn) =>
					btn
						.setButtonText("Open")
						.setIcon("documents")
						.onClick(async () => {
							const file =
								this.plugin.app.vault.getAbstractFileByPath(
									note.path
								);
							if (file instanceof TFile) {
								await this.plugin.app.workspace
									.getLeaf(false)
									.openFile(file);
								new Notice(`Opened ${file.basename}`);
								// Optionally update lastOpened here, or keep it only for automated opens
								// note.lastOpened = moment().format("YYYY-MM-DD");
								// await this.plugin.saveSettings();
								// this.display();
							} else {
								new Notice(`File not found: ${note.path}`);
							}
						})
				);
		});

		containerEl.createEl("h3", { text: "Manual Actions" });

		// Test button
		new Setting(containerEl)
			.setName("Open today's scheduled notes (manual)")
			.setDesc(
				"Manually open all scheduled notes that are due today. This will open notes even if they were already opened by the plugin today."
			)
			.addButton((btn) =>
				btn.setButtonText("Open Notes").onClick(() => {
					this.plugin.openEligibleScheduledNotes(); // Call the command-like function
				})
			);
	}
}

// -----------------------------------------------------------
// Modals
// -----------------------------------------------------------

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
				type: "weekly", // Consolidated from 'weekday' and 'weekly'
				name: "Weekly (Specific Day)",
				desc: "Open once per week on a specific day (e.g., every Monday)",
			},
			{
				type: "monthly",
				name: "Monthly",
				desc: "Open once per month on a specific day of the month",
			},
			{
				type: "custom",
				name: "Custom Interval",
				desc: "Open every X days, starting from a specified date",
			},
		];

		const buttonContainer = contentEl.createDiv();
		buttonContainer.style.display = "flex";
		buttonContainer.style.flexDirection = "column";
		buttonContainer.style.gap = "8px";
		buttonContainer.style.marginTop = "16px";

		options.forEach((option) => {
			const optionDiv = buttonContainer.createDiv();
			optionDiv.className = "scheduler-option-card"; // Add a class for potential styling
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
			cls: "mod-warning", // Obsidian's class for a "red" or "cancel" button
		});
		cancelBtn.style.padding = "8px 16px";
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
		contentEl.createEl("h2", { text: "Select a day of the week" });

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
			cls: "mod-warning",
		});
		cancelBtn.style.padding = "8px 16px";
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
		buttonContainer.style.justifyContent = "flex-end"; // Align buttons to the right

		const confirmBtn = buttonContainer.createEl("button", {
			text: "Confirm",
			cls: "mod-cta", // Obsidian's class for a primary action button
		});
		confirmBtn.style.padding = "8px 16px";
		confirmBtn.onclick = () => {
			const day = parseInt(input.value);
			if (day >= 1 && day <= 31) {
				this.close();
				this.onSelect(day);
			} else {
				new Notice("Please enter a valid day between 1 and 31.");
			}
		};

		const cancelBtn = buttonContainer.createEl("button", {
			text: "Cancel",
			cls: "mod-warning",
		});
		cancelBtn.style.padding = "8px 16px";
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
		const startLabel = form.createEl("label", {
			text: "Start date (inclusive):",
		});
		startLabel.style.display = "block";
		startLabel.style.marginBottom = "4px";

		const startInput = form.createEl("input");
		startInput.type = "date";
		startInput.value = moment().format("YYYY-MM-DD"); // Default to today
		startInput.style.width = "100%";
		startInput.style.padding = "8px";
		startInput.style.marginBottom = "16px";

		const buttonContainer = form.createDiv();
		buttonContainer.style.display = "flex";
		buttonContainer.style.gap = "8px";
		buttonContainer.style.justifyContent = "flex-end";

		const confirmBtn = buttonContainer.createEl("button", {
			text: "Confirm",
			cls: "mod-cta",
		});
		confirmBtn.style.padding = "8px 16px";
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
				new Notice(
					"Please enter valid interval days (1 or more) and a start date."
				);
			}
		};

		const cancelBtn = buttonContainer.createEl("button", {
			text: "Cancel",
			cls: "mod-warning",
		});
		cancelBtn.style.padding = "8px 16px";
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
