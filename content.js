(() => {
	"use strict";

	const DEFAULT_SETTINGS = {
		initialVisible: 3,
		stepSize: 3,
		maxVisibleLimit: 6,
		smartScroll: true
	};

	let settings = Object.assign({}, DEFAULT_SETTINGS);

	class TurnWrapper {
		constructor(index, element) {
			this.index = index;
			this.element = element;
			this.placeholder = document.createElement("div");
			this.placeholder.className = "ai-opt-placeholder";
			this.placeholder.setAttribute("data-turn-placeholder", String(index));
			this.placeholder.style.cssText = "display: none; height: 0px; margin: 0; padding: 0; border: none; pointer-events: none;";
			this.isAttached = true;
		}

		detach() {
			if (!this.isAttached) return;
			if (this.element.parentElement) {
				this.element.replaceWith(this.placeholder);
				this.isAttached = false;
			}
		}

		attach() {
			if (!this.isAttached && this.placeholder.parentElement) {
				this.element.style.display = "";
				this.placeholder.replaceWith(this.element);
				this.isAttached = true;
			} else if (this.isAttached) {
				this.element.style.display = "";
			}
		}

		getCurrentDomNode() {
			return this.isAttached ? this.element : this.placeholder;
		}
	}

	let turns = [];
	let visibleStartIndex = 0;
	let visibleEndIndex = 0;
	let isAllExpanded = false;
	let wasScrolledUpHistory = false;
	let userManuallyExpanded = false;

	let topControlBar = null;
	let bottomControlBar = null;
	let topSentinel = null;
	let bottomSentinel = null;
	let intersectionObserver = null;
	let mutationObserver = null;

	let isCompensating = false;
	let isStartingUp = true;
	let isScrollHandling = false;
	let isInitialized = false;

	function loadSettings(callback) {
		if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
			chrome.storage.sync.get(DEFAULT_SETTINGS, (stored) => {
				settings = Object.assign({}, DEFAULT_SETTINGS, stored);
				if (callback) callback();
			});
		} else {
			if (callback) callback();
		}
	}

	function listenToSettingsChanges() {
		if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
			chrome.storage.onChanged.addListener((changes, areaName) => {
				if (areaName === "sync" || areaName === "local") {
					for (const key in changes) {
						if (Object.prototype.hasOwnProperty.call(changes, key)) {
							settings[key] = changes[key].newValue;
						}
					}
					if (turns.length > 0) {
						reapplySettingsToCurrentTurns();
					}
				}
			});
		}
	}

	function listenToMessages() {
		if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
			chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
				if (request.type === "GET_EXPAND_STATE") {
					sendResponse({ isAllExpanded, turnsCount: turns.length });
					return true;
				}
				if (request.type === "TOGGLE_EXPAND_ALL") {
					toggleExpandAll(true);
					sendResponse({ isAllExpanded, turnsCount: turns.length });
					return true;
				}
			});
		}
	}

	function findTurnInitialElements() {
		let elements = Array.from(document.querySelectorAll("[data-scope-id=\"turn\"]"));
		if (elements.length === 0) {
			elements = Array.from(document.querySelectorAll(".CKgc1d[jsname=\"CS7uPe\"]"));
		}
		if (elements.length === 0) {
			elements = Array.from(document.querySelectorAll(".CKgc1d"));
		}
		return elements;
	}

	function getScrollMetrics() {
		const scrollY = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
		const docHeight = Math.max(
			document.documentElement.scrollHeight || 0,
			document.body.scrollHeight || 0,
			document.documentElement.clientHeight || 0
		);
		const winHeight = window.innerHeight || document.documentElement.clientHeight || 0;
		const scrollBottom = Math.max(0, docHeight - winHeight - scrollY);
		return { scrollY, docHeight, winHeight, scrollBottom };
	}

	function createElements() {
		if (!topSentinel) {
			topSentinel = document.createElement("div");
			topSentinel.className = "ai-opt-sentinel ai-opt-top-sentinel";
		}

		if (!topControlBar) {
			topControlBar = document.createElement("div");
			topControlBar.className = "ai-opt-control-bar";
			topControlBar.style.display = "none";

			const statusSpan = document.createElement("span");
			statusSpan.className = "ai-opt-status";
			topControlBar.appendChild(statusSpan);

			const showMoreBtn = document.createElement("button");
			showMoreBtn.className = "ai-opt-btn ai-opt-btn-more";
			showMoreBtn.type = "button";
			showMoreBtn.addEventListener("click", () => {
				userManuallyExpanded = true;
				revealPreviousBatch(true);
			});
			topControlBar.appendChild(showMoreBtn);

			const toggleAllBtn = document.createElement("button");
			toggleAllBtn.className = "ai-opt-btn ai-opt-btn-secondary ai-opt-btn-toggle-all";
			toggleAllBtn.type = "button";
			toggleAllBtn.textContent = "Показать все";
			toggleAllBtn.addEventListener("click", () => {
				toggleExpandAll();
			});
			topControlBar.appendChild(toggleAllBtn);
		}

		if (!bottomSentinel) {
			bottomSentinel = document.createElement("div");
			bottomSentinel.className = "ai-opt-sentinel ai-opt-bottom-sentinel";
		}

		if (!bottomControlBar) {
			bottomControlBar = document.createElement("div");
			bottomControlBar.className = "ai-opt-bottom-bar";
			bottomControlBar.style.display = "none";

			const statusSpan = document.createElement("span");
			statusSpan.className = "ai-opt-status";
			bottomControlBar.appendChild(statusSpan);

			const showNextBtn = document.createElement("button");
			showNextBtn.className = "ai-opt-btn ai-opt-btn-next";
			showNextBtn.type = "button";
			showNextBtn.textContent = `Вниз (+${settings.stepSize})`;
			showNextBtn.addEventListener("click", () => {
				revealNextBatch(true);
			});
			bottomControlBar.appendChild(showNextBtn);

			const toEndBtn = document.createElement("button");
			toEndBtn.className = "ai-opt-btn ai-opt-btn-secondary";
			toEndBtn.type = "button";
			toEndBtn.textContent = "К последним";
			toEndBtn.addEventListener("click", () => {
				jumpToBottom();
			});
			bottomControlBar.appendChild(toEndBtn);
		}
	}

	function positionControlElements() {
		if (turns.length === 0) return;

		createElements();

		const currentFirstVisible = turns[visibleStartIndex] ? turns[visibleStartIndex].getCurrentDomNode() : null;
		if (currentFirstVisible && currentFirstVisible.parentElement) {
			if (topControlBar.nextElementSibling !== currentFirstVisible || topSentinel.nextElementSibling !== topControlBar) {
				currentFirstVisible.before(topSentinel, topControlBar);
			}
		}

		const currentLastVisible = turns[visibleEndIndex] ? turns[visibleEndIndex].getCurrentDomNode() : null;
		if (currentLastVisible && currentLastVisible.parentElement) {
			if (bottomControlBar.previousElementSibling !== currentLastVisible || bottomSentinel.previousElementSibling !== bottomControlBar) {
				currentLastVisible.after(bottomControlBar, bottomSentinel);
			}
		}

		if (intersectionObserver && settings.smartScroll) {
			intersectionObserver.disconnect();
			if (topSentinel && topSentinel.isConnected) intersectionObserver.observe(topSentinel);
			if (bottomSentinel && bottomSentinel.isConnected) intersectionObserver.observe(bottomSentinel);
		}
	}

	function updateControlBarsUI() {
		if (!topControlBar || !bottomControlBar) return;

		const totalCount = turns.length;
		const visibleCount = isAllExpanded ? totalCount : Math.max(0, visibleEndIndex - visibleStartIndex + 1);
		const hiddenAbove = isAllExpanded ? 0 : visibleStartIndex;
		const hiddenBelow = isAllExpanded ? 0 : (totalCount - 1 - visibleEndIndex);

		const topStatus = topControlBar.querySelector(".ai-opt-status");
		const topMoreBtn = topControlBar.querySelector(".ai-opt-btn-more");
		const topToggleBtn = topControlBar.querySelector(".ai-opt-btn-toggle-all");

		if (topStatus) {
			topStatus.textContent = isAllExpanded
				? `Показаны все ${totalCount} сообщ.`
				: `Показано ${visibleCount} из ${totalCount} (макс: ${settings.maxVisibleLimit})`;
		}

		if (topToggleBtn) {
			topToggleBtn.textContent = isAllExpanded ? "Скрыть все" : "Показать все";
		}

		if (hiddenAbove <= 0 && !isAllExpanded) {
			topControlBar.style.display = "none";
		} else {
			topControlBar.style.display = "flex";
			if (topMoreBtn) {
				if (isAllExpanded || hiddenAbove <= 0) {
					topMoreBtn.style.display = "none";
				} else {
					topMoreBtn.style.display = "inline-flex";
					const nextBatch = Math.min(settings.stepSize, hiddenAbove);
					topMoreBtn.textContent = `Показать ещё (+${nextBatch})`;
				}
			}
		}

		const bottomStatus = bottomControlBar.querySelector(".ai-opt-status");
		const bottomNextBtn = bottomControlBar.querySelector(".ai-opt-btn-next");

		if (bottomStatus) {
			bottomStatus.textContent = `Скрыто снизу: ${hiddenBelow}`;
		}

		if (hiddenBelow <= 0 || isAllExpanded) {
			bottomControlBar.style.display = "none";
		} else {
			bottomControlBar.style.display = "flex";
			if (bottomNextBtn) {
				const nextBatch = Math.min(settings.stepSize, hiddenBelow);
				bottomNextBtn.textContent = `Вниз (+${nextBatch})`;
			}
		}
	}

	function applyVisibility() {
		turns.forEach((turn, index) => {
			if (isAllExpanded || (index >= visibleStartIndex && index <= visibleEndIndex)) {
				turn.attach();
			} else {
				turn.detach();
			}
		});

		positionControlElements();
		updateControlBarsUI();
	}

	function revealPreviousBatch(forceManual) {
		if (visibleStartIndex <= 0 || isCompensating || isStartingUp || isAllExpanded) return;

		const anchorWrapper = turns[visibleStartIndex];
		if (!anchorWrapper) return;
		const anchorNode = anchorWrapper.getCurrentDomNode();
		if (!anchorNode) return;

		const anchorRectBefore = anchorNode.getBoundingClientRect();

		isCompensating = true;

		try {
			let targetStart = Math.max(0, visibleStartIndex - settings.stepSize);
			let targetEnd = visibleEndIndex;

			if (settings.smartScroll) {
				const count = targetEnd - targetStart + 1;
				if (count > settings.maxVisibleLimit) {
					targetEnd = targetStart + settings.maxVisibleLimit - 1;
				}
			} else if (!forceManual) {
				const count = targetEnd - targetStart + 1;
				if (count > settings.maxVisibleLimit) {
					targetStart = Math.max(0, targetEnd - settings.maxVisibleLimit + 1);
				}
			}

			visibleStartIndex = targetStart;
			visibleEndIndex = Math.min(turns.length - 1, targetEnd);
			wasScrolledUpHistory = true;

			applyVisibility();

			const anchorRectAfter = anchorWrapper.getCurrentDomNode().getBoundingClientRect();
			const delta = anchorRectAfter.top - anchorRectBefore.top;

			if (delta !== 0) {
				window.scrollBy(0, delta);
			}
		} catch (err) {
			console.error("[AI Mode Optimizer] revealPreviousBatch error:", err);
		} finally {
			setTimeout(() => {
				isCompensating = false;
			}, 60);
		}
	}

	function revealNextBatch(forceManual) {
		if (visibleEndIndex >= turns.length - 1 || isCompensating || isStartingUp || isAllExpanded) return;

		const anchorWrapper = turns[visibleEndIndex];
		if (!anchorWrapper) return;
		const anchorNode = anchorWrapper.getCurrentDomNode();
		if (!anchorNode) return;

		const anchorRectBefore = anchorNode.getBoundingClientRect();

		isCompensating = true;

		try {
			let targetEnd = Math.min(turns.length - 1, visibleEndIndex + settings.stepSize);
			let targetStart = visibleStartIndex;

			if (settings.smartScroll) {
				const count = targetEnd - targetStart + 1;
				if (count > settings.maxVisibleLimit) {
					targetStart = Math.max(0, targetEnd - settings.maxVisibleLimit + 1);
				}
			} else if (!forceManual) {
				const count = targetEnd - targetStart + 1;
				if (count > settings.maxVisibleLimit) {
					targetEnd = Math.min(turns.length - 1, targetStart + settings.maxVisibleLimit - 1);
				}
			}

			visibleStartIndex = targetStart;
			visibleEndIndex = targetEnd;

			applyVisibility();

			const anchorRectAfter = anchorWrapper.getCurrentDomNode().getBoundingClientRect();
			const delta = anchorRectAfter.top - anchorRectBefore.top;

			if (delta !== 0) {
				window.scrollBy(0, delta);
			}
		} catch (err) {
			console.error("[AI Mode Optimizer] revealNextBatch error:", err);
		} finally {
			setTimeout(() => {
				isCompensating = false;
			}, 60);
		}
	}

	function collapseToInitialAtBottom() {
		if (isCompensating || isStartingUp || isAllExpanded || turns.length === 0) return;

		const targetStart = Math.max(0, turns.length - settings.initialVisible);
		if (visibleStartIndex === targetStart && visibleEndIndex === turns.length - 1) {
			return;
		}

		isCompensating = true;

		try {
			visibleStartIndex = targetStart;
			visibleEndIndex = turns.length - 1;

			applyVisibility();

			const { docHeight, winHeight } = getScrollMetrics();
			const maxScroll = Math.max(0, docHeight - winHeight);
			window.scrollTo({ top: maxScroll, behavior: "instant" });
		} catch (err) {
			console.error("[AI Mode Optimizer] collapse error:", err);
		} finally {
			setTimeout(() => {
				isCompensating = false;
				wasScrolledUpHistory = false;
				userManuallyExpanded = false;
			}, 100);
		}
	}

	function jumpToBottom() {
		if (turns.length === 0 || isCompensating) return;

		isAllExpanded = false;
		visibleEndIndex = turns.length - 1;
		visibleStartIndex = Math.max(0, turns.length - settings.initialVisible);

		applyVisibility();

		const { docHeight, winHeight } = getScrollMetrics();
		const maxScroll = Math.max(0, docHeight - winHeight);
		window.scrollTo({ top: maxScroll, behavior: "smooth" });

		wasScrolledUpHistory = false;
		userManuallyExpanded = false;
	}

	function toggleExpandAll(scrollDownOnExpand) {
		if (turns.length === 0 || isCompensating) return;

		isAllExpanded = !isAllExpanded;

		if (isAllExpanded) {
			visibleStartIndex = 0;
			visibleEndIndex = turns.length - 1;
			wasScrolledUpHistory = false;
			userManuallyExpanded = false;
		} else {
			visibleEndIndex = turns.length - 1;
			visibleStartIndex = Math.max(0, turns.length - settings.initialVisible);
			wasScrolledUpHistory = false;
			userManuallyExpanded = false;
		}

		applyVisibility();

		if (!isAllExpanded) {
			const { docHeight, winHeight } = getScrollMetrics();
			const maxScroll = Math.max(0, docHeight - winHeight);
			window.scrollTo({ top: maxScroll, behavior: "instant" });
		} else if (scrollDownOnExpand) {
			const scrollToBottom = () => {
				const { docHeight, winHeight } = getScrollMetrics();
				const maxScroll = Math.max(0, docHeight - winHeight);
				window.scrollTo({ top: maxScroll, behavior: "instant" });
			};
			scrollToBottom();
			requestAnimationFrame(scrollToBottom);
			setTimeout(scrollToBottom, 80);
		}

		try {
			if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
				chrome.runtime.sendMessage({ type: "EXPAND_STATE_CHANGED", isAllExpanded });
			}
		} catch (e) {
			// ignore if popup closed
		}
	}

	function handleScrollCheck() {
		if (!settings.smartScroll || isCompensating || isStartingUp || isAllExpanded || turns.length === 0) {
			return;
		}

		const { scrollY, winHeight, scrollBottom } = getScrollMetrics();

		if (scrollBottom > 200) {
			userManuallyExpanded = false;
			if (visibleStartIndex < turns.length - settings.initialVisible || visibleEndIndex < turns.length - 1) {
				wasScrolledUpHistory = true;
			}
		}

		if (visibleStartIndex > 0) {
			const topBarRect = topControlBar ? topControlBar.getBoundingClientRect() : null;
			const isTopBarNear = topBarRect && topBarRect.top <= winHeight && topBarRect.bottom >= -350;
			const isNearPageTop = scrollY <= 250;

			if (isTopBarNear || isNearPageTop) {
				revealPreviousBatch(false);
				return;
			}
		}

		if (visibleEndIndex < turns.length - 1) {
			const bottomBarRect = bottomControlBar ? bottomControlBar.getBoundingClientRect() : null;
			const isBottomBarNear = bottomBarRect && bottomBarRect.top <= winHeight + 350 && bottomBarRect.bottom >= 0;

			if (isBottomBarNear) {
				revealNextBatch(false);
				return;
			}
		} else if (wasScrolledUpHistory && !userManuallyExpanded) {
			if (scrollBottom <= 150) {
				const currentCount = visibleEndIndex - visibleStartIndex + 1;
				if (currentCount > settings.initialVisible) {
					collapseToInitialAtBottom();
				}
			}
		}
	}

	function setupScrollListeners() {
		const onScroll = () => {
			if (isScrollHandling) return;
			isScrollHandling = true;
			requestAnimationFrame(() => {
				handleScrollCheck();
				isScrollHandling = false;
			});
		};

		window.addEventListener("scroll", onScroll, { passive: true, capture: true });
		document.addEventListener("scroll", onScroll, { passive: true, capture: true });
		window.addEventListener("wheel", onScroll, { passive: true, capture: true });
	}

	function setupIntersectionObserver() {
		if (intersectionObserver) {
			intersectionObserver.disconnect();
			intersectionObserver = null;
		}

		if (!settings.smartScroll) {
			return;
		}

		intersectionObserver = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting && !isCompensating && !isStartingUp && !isAllExpanded) {
					if (entry.target === topSentinel && visibleStartIndex > 0) {
						revealPreviousBatch(false);
					} else if (entry.target === bottomSentinel && visibleEndIndex < turns.length - 1) {
						revealNextBatch(false);
					}
				}
			}
		}, {
			root: null,
			rootMargin: "300px 0px 300px 0px",
			threshold: 0
		});

		if (topSentinel && topSentinel.isConnected) intersectionObserver.observe(topSentinel);
		if (bottomSentinel && bottomSentinel.isConnected) intersectionObserver.observe(bottomSentinel);
	}

	function initThread(rawElements) {
		turns = rawElements.map((el, i) => new TurnWrapper(i, el));
		const total = turns.length;
		isAllExpanded = false;
		visibleEndIndex = total - 1;
		visibleStartIndex = Math.max(0, total - settings.initialVisible);

		positionControlElements();
		applyVisibility();
		setupIntersectionObserver();

		isStartingUp = true;
		isCompensating = true;

		const pinToBottom = () => {
			const { docHeight, winHeight } = getScrollMetrics();
			const maxScroll = Math.max(0, docHeight - winHeight);
			window.scrollTo({ top: maxScroll, behavior: "instant" });
		};

		pinToBottom();

		setTimeout(() => {
			pinToBottom();
			isCompensating = false;
			isStartingUp = false;
			wasScrolledUpHistory = false;
			userManuallyExpanded = false;
		}, 500);
	}

	function reapplySettingsToCurrentTurns() {
		if (turns.length === 0) return;
		if (!isAllExpanded) {
			const total = turns.length;
			visibleEndIndex = total - 1;
			visibleStartIndex = Math.max(0, total - settings.initialVisible);
		}

		positionControlElements();
		applyVisibility();
		setupIntersectionObserver();

		if (!isAllExpanded) {
			const { docHeight, winHeight } = getScrollMetrics();
			const maxScroll = Math.max(0, docHeight - winHeight);
			window.scrollTo({ top: maxScroll, behavior: "instant" });
		}
	}

	function reconcileTurns() {
		const currentElements = findTurnInitialElements();
		if (currentElements.length === 0) return;

		// If thread changed completely in SPA navigation
		if (turns.length > 0 && !turns[0].element.isConnected && !turns[0].placeholder.isConnected) {
			initThread(currentElements);
			return;
		}

		const prevTotal = turns.length;
		const wasAtBottom = (turns.length === 0) || (visibleEndIndex >= prevTotal - 1);

		let newTurnsCount = 0;
		for (const el of currentElements) {
			if (!turns.some((t) => t.element === el)) {
				const newIndex = turns.length;
				turns.push(new TurnWrapper(newIndex, el));
				newTurnsCount++;
			}
		}

		if (newTurnsCount > 0) {
			// Sort turns strictly by DOM order
			turns.sort((a, b) => {
				const nodeA = a.getCurrentDomNode();
				const nodeB = b.getCurrentDomNode();
				if (nodeA === nodeB) return 0;
				const pos = nodeA.compareDocumentPosition(nodeB);
				return (pos & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
			});
			turns.forEach((t, i) => {
				t.index = i;
				t.placeholder.setAttribute("data-turn-placeholder", String(i));
			});

			if (!isAllExpanded) {
				if (wasAtBottom || (visibleStartIndex === 0 && visibleEndIndex === 0)) {
					visibleEndIndex = turns.length - 1;
					visibleStartIndex = Math.max(0, visibleEndIndex - settings.initialVisible + 1);
				}
			}

			positionControlElements();
			applyVisibility();

			if (wasAtBottom && !isAllExpanded) {
				const { docHeight, winHeight } = getScrollMetrics();
				const maxScroll = Math.max(0, docHeight - winHeight);
				window.scrollTo({ top: maxScroll, behavior: "instant" });
			}
		}
	}

	function setupMutationObserver() {
		if (mutationObserver) {
			mutationObserver.disconnect();
		}

		mutationObserver = new MutationObserver((mutations) => {
			let shouldReconcile = false;

			for (const mutation of mutations) {
				if (mutation.type === "childList" && mutation.addedNodes.length > 0) {
					for (const node of mutation.addedNodes) {
						if (node.nodeType === Node.ELEMENT_NODE) {
							// Skip our own injected elements
							if (node.classList && (
								node.classList.contains("ai-opt-placeholder") ||
								node.classList.contains("ai-opt-control-bar") ||
								node.classList.contains("ai-opt-bottom-bar") ||
								node.classList.contains("ai-opt-sentinel")
							)) {
								continue;
							}

							// Check if this node is an existing turn
							if (turns.some((t) => t.element === node)) {
								continue;
							}

							// Check if an unmanaged turn or container with turns was added
							if (node.getAttribute && (node.getAttribute("data-scope-id") === "turn" || node.classList.contains("CKgc1d"))) {
								shouldReconcile = true;
								break;
							} else if (node.querySelector && node.querySelector("[data-scope-id=\"turn\"], .CKgc1d")) {
								shouldReconcile = true;
								break;
							}
						}
					}
				}
				if (shouldReconcile) break;
			}

			if (shouldReconcile) {
				reconcileTurns();
			}
		});

		mutationObserver.observe(document.body, {
			childList: true,
			subtree: true
		});
	}

	function init() {
		loadSettings(() => {
			listenToSettingsChanges();
			listenToMessages();

			const rawElements = findTurnInitialElements();
			if (rawElements.length > 0) {
				initThread(rawElements);
				setupScrollListeners();
				setupMutationObserver();
				isInitialized = true;
			}

			let attempts = 0;
			const retryInterval = setInterval(() => {
				attempts++;
				if (!isInitialized) {
					const raws = findTurnInitialElements();
					if (raws.length > 0) {
						clearInterval(retryInterval);
						initThread(raws);
						setupScrollListeners();
						setupMutationObserver();
						isInitialized = true;
					}
				} else {
					// Progressive streaming chunks reconciliation
					reconcileTurns();
				}

				if (attempts > 30) {
					clearInterval(retryInterval);
				}
			}, 300);

			window.addEventListener("load", () => {
				reconcileTurns();
			});
		});
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init);
	} else {
		init();
	}
})();