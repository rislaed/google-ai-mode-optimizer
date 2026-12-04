(() => {
	"use strict";

	const DEFAULT_SETTINGS = {
		initialVisible: 3,
		stepSize: 3,
		maxVisibleLimit: 6,
		smartScroll: true
	};

	const initialVisibleInput = document.getElementById("initialVisible");
	const stepSizeInput = document.getElementById("stepSize");
	const maxVisibleLimitInput = document.getElementById("maxVisibleLimit");
	const smartScrollInput = document.getElementById("smartScroll");
	const saveBtn = document.getElementById("saveBtn");
	const toggleExpandBtn = document.getElementById("toggleExpandBtn");
	const saveStatus = document.getElementById("saveStatus");

	let isExpanded = false;

	function updateExpandBtn(expanded) {
		isExpanded = !!expanded;
		if (toggleExpandBtn) {
			toggleExpandBtn.textContent = isExpanded ? "Скрыть все" : "Показать все";
			if (isExpanded) {
				toggleExpandBtn.classList.add("active");
			} else {
				toggleExpandBtn.classList.remove("active");
			}
		}
	}

	function syncExpandStateWithTab() {
		if (typeof chrome === "undefined" || !chrome.tabs) return;

		chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
			if (!tabs || !tabs[0] || !tabs[0].id) {
				if (toggleExpandBtn) toggleExpandBtn.disabled = true;
				return;
			}

			chrome.tabs.sendMessage(tabs[0].id, { type: "GET_EXPAND_STATE" }, (response) => {
				if (chrome.runtime.lastError || !response) {
					if (toggleExpandBtn) toggleExpandBtn.disabled = true;
					return;
				}
				if (toggleExpandBtn) toggleExpandBtn.disabled = false;
				updateExpandBtn(response.isAllExpanded);
			});
		});
	}

	function handleToggleExpand() {
		if (typeof chrome === "undefined" || !chrome.tabs) return;

		chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
			if (!tabs || !tabs[0] || !tabs[0].id) return;

			chrome.tabs.sendMessage(tabs[0].id, { type: "TOGGLE_EXPAND_ALL" }, (response) => {
				if (chrome.runtime.lastError || !response) return;
				updateExpandBtn(response.isAllExpanded);
			});
		});
	}

	function loadSettings() {
		chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
			initialVisibleInput.value = items.initialVisible;
			stepSizeInput.value = items.stepSize;
			maxVisibleLimitInput.value = items.maxVisibleLimit;
			smartScrollInput.checked = items.smartScroll;
		});

		syncExpandStateWithTab();
	}

	function saveSettings() {
		const newSettings = {
			initialVisible: Math.max(1, parseInt(initialVisibleInput.value, 10) || DEFAULT_SETTINGS.initialVisible),
			stepSize: Math.max(1, parseInt(stepSizeInput.value, 10) || DEFAULT_SETTINGS.stepSize),
			maxVisibleLimit: Math.max(2, parseInt(maxVisibleLimitInput.value, 10) || DEFAULT_SETTINGS.maxVisibleLimit),
			smartScroll: smartScrollInput.checked
		};

		chrome.storage.sync.set(newSettings, () => {
			showFeedback("Сохранено");
		});
	}

	function showFeedback(text) {
		saveStatus.textContent = text;
		saveStatus.classList.add("visible");
		setTimeout(() => {
			saveStatus.classList.remove("visible");
		}, 1500);
	}

	if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
		chrome.runtime.onMessage.addListener((message) => {
			if (message && message.type === "EXPAND_STATE_CHANGED") {
				updateExpandBtn(message.isAllExpanded);
			}
		});
	}

	saveBtn.addEventListener("click", saveSettings);
	if (toggleExpandBtn) {
		toggleExpandBtn.addEventListener("click", handleToggleExpand);
	}
	[initialVisibleInput, stepSizeInput, maxVisibleLimitInput, smartScrollInput].forEach((input) => {
		input.addEventListener("change", saveSettings);
	});

	document.addEventListener("DOMContentLoaded", loadSettings);
})();