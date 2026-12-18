"use strict";

const byId = (id) => document.getElementById(id);
const screens = {
  home: byId("home"),
  menu: byId("menu"),
  contacts: byId("contacts"),
  transfer: byId("transfer"),
  success: byId("success"),
};
const contactsForm = byId("contacts-search-form");
const contactsSearch = byId("contacts-search");
const contactsClear = byId("contacts-clear");
const contactsQr = byId("contacts-qr");
const contactsList = screens.contacts.querySelectorAll("[data-contact]");
const contactsInitialGroup = byId("contacts-initial-group");
const contactMomItem = byId("contact-mom-item");
const contactMom = byId("contact-mom");
const form = byId("transfer-form");
const amount = byId("amount");
const amountRow = amount.closest(".amount-row");
const amountField = byId("amount-field");
const amountMirror = byId("amount-mirror");
const quickAmounts = byId("quick-amounts");
const bankTrigger = byId("choose-bank");
const bankPicker = byId("bank-picker");
const bankOptions = bankPicker.querySelectorAll("[data-bank]");
const send = byId("send");
const sendLabel = byId("send-label");
const sendStatus = byId("send-status");
const successAmount = byId("success-amount");
const successRecipient = byId("success-recipient");
const themeColor = document.querySelector('meta[name="theme-color"]');
const viewport = window.visualViewport;
const keyboardDismissDistance = 48;
const numberFormat = new Intl.NumberFormat("ru-RU");
const banks = {
  sber: { name: "Сбер", image: "success-recipient.svg", note: "Без комиссии. Мария Александровна С." },
  tbank: { name: "Т-Банк", image: "success-recipient-tbank.svg", note: "Без комиссии. Мария Александровна С. в Т-Банк." },
};

let currentScreen = "home";
let selectedScenario = 1;
let digits = "";
let editing = true;
let focusHeight = 0;
let focusViewportHeight = 0;
let keyboardSession = false;
let keyboardSeen = false;
let firstTransferWidth = 0;
let firstKeyboardHeight = null;
let firstKeyboardSettleTimer = null;
let firstKeyboardCloseFallback = null;
let sendTimer = null;
let viewportFrame = 0;
let currentBank = "sber";
let bankPickerPending = false;
let bankPickerSettleTimer = null;
let bankPickerOpenedByKeyboard = false;
let keyboardDismissTouch = null;

history.scrollRestoration = "manual";
history.replaceState({ screen: "home" }, "");

function show(screen, animateStatus = false) {
  currentScreen = screen;
  themeColor.content = screen === "home" ? "#c9eeee" : "#ffffff";
  if (screen !== "transfer") {
    cancelBankPickerRequest();
    if (bankPicker.open) bankPicker.close();
  }
  screens.transfer.classList.toggle("under-status", animateStatus);
  screens.transfer.inert = animateStatus;
  screens.success.classList.toggle("status-entering", animateStatus);
  for (const [name, element] of Object.entries(screens)) {
    element.hidden = name !== screen && !(animateStatus && name === "transfer");
  }
  if (!animateStatus) stopSending();
  window.scrollTo(0, 0);
  syncKeyboardLayout();
}

function navigate(screen, animateStatus = false) {
  const state = { screen };
  if (screen === "transfer") state.viaContacts = currentScreen === "contacts";
  if (animateStatus) {
    state.viaContacts = history.state?.viaContacts === true;
    history.replaceState(state, "");
  } else {
    history.pushState(state, "");
  }
  show(screen, animateStatus);
}

function normalizedName(value) {
  return value.trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
}

function filterContacts() {
  const query = normalizedName(contactsSearch.value);
  const isPhoneQuery = /^(?=.*\d)[\d+().\s-]+$/.test(query);
  const digits = isPhoneQuery ? query.replace(/\D/g, "") : "";
  const international = digits.startsWith("8") ? `7${digits.slice(1)}` : digits;
  const matchesMomPrefix = query && normalizedName(contactMomItem.dataset.contact).startsWith(query);
  let matches = 0;
  for (const contact of contactsList) {
    const matchesName = normalizedName(contact.dataset.contact).includes(query) &&
      (!matchesMomPrefix || contact === contactMomItem);
    const matchesPhone = contact.dataset.phone.includes(digits) ||
      contact.dataset.phone.startsWith(international);
    const visible = !query || (isPhoneQuery ? matchesPhone : matchesName);
    contact.hidden = !visible;
    if (visible) matches += 1;
  }
  contactsInitialGroup.hidden = Boolean(query);
  contactsClear.hidden = !contactsSearch.value;
  contactsQr.hidden = Boolean(contactsSearch.value);
  return matches;
}

function clearContactSearch() {
  contactsSearch.value = "";
  filterContacts();
  contactsSearch.focus({ preventScroll: true });
}

function openContacts() {
  navigate("contacts");
  clearContactSearch();
}

function getAmountLabel() {
  return `${numberFormat.format(Number(digits))} ₽`;
}

function renderAmount() {
  const hasAmount = Number(digits) > 0;
  const formatted = numberFormat.format(Number(digits));
  if (amount.value !== formatted) amount.value = formatted;
  amountMirror.textContent = formatted;
  quickAmounts.inert = hasAmount;
  quickAmounts.setAttribute("aria-hidden", String(hasAmount));
  quickAmounts.parentElement.classList.toggle("has-amount", hasAmount);
  screens.transfer.classList.toggle("has-entered-amount", hasAmount);
  sendLabel.textContent = hasAmount ? `Перевести ${getAmountLabel()}` : "Перевести";
  renderStep();
}

function renderStep() {
  const sending = sendTimer !== null;
  send.disabled = editing || sending || Number(digits) <= 0;
  bankTrigger.disabled = sending;
  amount.readOnly = sending;
  screens.transfer.classList.toggle("ready-to-send", !editing);
}

function selectBank(bank) {
  currentBank = bank;
  screens.transfer.classList.toggle("using-tbank", bank === "tbank");
  const recipient = screens.transfer.classList.contains("scenario-two")
    ? banks[bank].name : `Мария Александровна С., ${banks[bank].name}`;
  bankTrigger.setAttribute("aria-label", `${recipient}. Выбрать банк`);
  for (const option of bankOptions) {
    option.setAttribute("aria-pressed", String(option.dataset.bank === bank));
  }
}

function cancelBankPickerRequest() {
  window.clearTimeout(bankPickerSettleTimer);
  bankPickerPending = false;
  bankPickerSettleTimer = null;
}

function showBankPicker() {
  cancelBankPickerRequest();
  if (currentScreen !== "transfer" || bankPicker.open) return;
  resetKeyboardSession();
  finishEntry();
  if (bankPickerOpenedByKeyboard) bankTrigger.focus({ preventScroll: true });
  bankPicker.showModal();
  syncKeyboardLayout();
}

function openBankPicker(event) {
  if (bankPicker.open || bankPickerPending) return;
  bankPickerOpenedByKeyboard = !event.pointerType && event.detail === 0;
  if (!viewport || (!keyboardSeen && document.activeElement !== amount)) {
    showBankPicker();
    return;
  }
  clearFirstKeyboardClose();
  bankPickerPending = true;
  amount.blur();
  syncKeyboardLayout();
}

function stopSending() {
  window.clearTimeout(sendTimer);
  sendTimer = null;
  send.removeAttribute("aria-busy");
  sendStatus.textContent = "";
  renderStep();
}

function startSending() {
  successAmount.textContent = getAmountLabel();
  screens.success.classList.toggle("using-tbank", currentBank === "tbank");
  successRecipient.src = `assets/${banks[currentBank].image}`;
  successRecipient.alt = banks[currentBank].note;
  send.setAttribute("aria-busy", "true");
  sendStatus.textContent = "Перевод выполняется";
  // Match the pressed state and loading beat of the reference reel.
  sendTimer = window.setTimeout(() => {
    navigate("success", true);
    byId("success-title").focus({ preventScroll: true });
  }, 975);
  renderStep();
}

function syncCaret() {
  const end = amount.value.length;
  amountField.classList.toggle("caret-at-end",
    amount.selectionStart === end && amount.selectionEnd === end);
}

function putCaretAtEnd() {
  const end = amount.value.length;
  amount.setSelectionRange(end, end);
  syncCaret();
}

function startTransfer() {
  digits = "";
  resetKeyboardSession();
  const expandedStart = selectedScenario === 2;
  screens.transfer.classList.toggle("scenario-two", expandedStart);
  editing = !expandedStart;
  selectBank("sber");
  renderAmount();
  navigate("transfer");
  if (editing) {
    // Focus within the original tap so mobile Safari can present its own keypad.
    amount.focus({ preventScroll: true });
    putCaretAtEnd();
  }
}

function finishEntry() {
  if (currentScreen !== "transfer" || bankPicker.open || bankPickerPending || !editing) return;
  if (keyboardSeen && !screens.transfer.classList.contains("scenario-two")) {
    // Some browsers deliver blur before sending any viewport resize events.
    firstKeyboardCloseFallback ??= window.setTimeout(completeFirstKeyboardClose, 550);
    amount.blur();
    return;
  }
  editing = false;
  renderStep();
  amount.blur();
}

function clearFirstKeyboardClose() {
  window.clearTimeout(firstKeyboardSettleTimer);
  window.clearTimeout(firstKeyboardCloseFallback);
  firstKeyboardSettleTimer = null;
  firstKeyboardCloseFallback = null;
}

function resetKeyboardSession() {
  keyboardSession = false;
  keyboardSeen = false;
  clearFirstKeyboardClose();
}

function completeFirstKeyboardClose() {
  resetKeyboardSession();
  syncKeyboardLayout();
  finishEntry();
}

function syncFirstTransferSpacing(layoutHeight, keyboardOpen) {
  const width = document.documentElement.clientWidth;
  const style = screens.transfer.style;
  if (width !== firstTransferWidth) {
    firstTransferWidth = width;
    firstKeyboardHeight = null;
    style.setProperty("--first-transfer-height", `${Math.max(layoutHeight, viewport.height)}px`);
    style.removeProperty("--first-keyboard-height");
  }
  // Keep the spacing chosen for the keyboard until this transfer screen closes.
  if (keyboardOpen && (firstKeyboardHeight === null || viewport.height < firstKeyboardHeight)) {
    firstKeyboardHeight = viewport.height;
    style.setProperty("--first-keyboard-height", `${firstKeyboardHeight}px`);
  }
}

function syncKeyboardLayout() {
  if (currentScreen !== "transfer") {
    resetKeyboardSession();
    firstTransferWidth = 0;
    screens.transfer.style.removeProperty("--keyboard-layout-shift");
    screens.transfer.style.removeProperty("--keyboard-viewport-top");
    screens.transfer.style.removeProperty("--transfer-visible-height");
    return;
  }
  if (!viewport) return;

  // Safari can pan the visual viewport while keeping the layout viewport in place.
  const viewportTop = Math.max(0, viewport.offsetTop);
  const layoutHeight = document.documentElement.clientHeight;
  if (bankPicker.open) {
    bankPicker.style.setProperty("--bank-picker-visible-height", `${viewport.height}px`);
  }
  const secondScenario = screens.transfer.classList.contains("scenario-two");
  if (viewportTop > 0 && editing && secondScenario) {
    screens.transfer.style.setProperty("--keyboard-viewport-top", `${viewportTop}px`);
  } else {
    screens.transfer.style.removeProperty("--keyboard-viewport-top");
  }

  const occludedHeight = focusHeight - viewport.height;
  const unzoomed = viewport.scale < 1.05;
  const keyboardOpen = keyboardSession && unzoomed && occludedHeight > (keyboardSeen ? 70 : 105);
  if (!secondScenario) syncFirstTransferSpacing(layoutHeight, keyboardOpen);

  if (keyboardOpen) {
    keyboardSeen = true;
    // Keep the send button below the keypad in browsers that resize the layout viewport too.
    const layoutShift = Math.max(0, focusHeight - layoutHeight);
    screens.transfer.style.setProperty("--keyboard-layout-shift", `${layoutShift}px`);
  } else if (secondScenario || !keyboardSeen) {
    screens.transfer.style.removeProperty("--keyboard-layout-shift");
  }
  screens.transfer.style.setProperty("--transfer-visible-height", `${viewport.height}px`);

  if (bankPickerPending) {
    window.clearTimeout(bankPickerSettleTimer);
    const heightChange = focusViewportHeight - viewport.height;
    const heightRestored = heightChange <= 2;
    // Safari can return a shorter viewport if its browser bars reappear.
    const bottomCovered = layoutHeight - viewportTop - viewport.height;
    const toolbarHeightChange = heightChange <= 70 && bottomCovered <= focusHeight - focusViewportHeight + 2;
    if (unzoomed && occludedHeight <= 105 && (heightRestored || toolbarHeightChange)) {
      bankPickerSettleTimer = window.setTimeout(showBankPicker, heightRestored ? 90 : 240);
    }
    return;
  }

  // Android can dismiss the keypad via system Back and leave the input focused.
  window.clearTimeout(firstKeyboardSettleTimer);
  firstKeyboardSettleTimer = null;
  if (keyboardSeen && unzoomed && occludedHeight <= 70) {
    if (secondScenario) {
      resetKeyboardSession();
      finishEntry();
    } else {
      firstKeyboardSettleTimer = window.setTimeout(completeFirstKeyboardClose, 110);
    }
  }
  if (!editing && !keyboardSeen) keyboardSession = false;
}

function scheduleKeyboardLayout() {
  if (viewportFrame) return;
  viewportFrame = window.requestAnimationFrame(() => {
    viewportFrame = 0;
    syncKeyboardLayout();
  });
}

function formattedCaret(value, digitCount) {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (/\d/.test(value[index])) seen += 1;
    if (seen === digitCount) return index + 1;
  }
  return value.length;
}

byId("open-menu").addEventListener("click", () => navigate("menu"));
byId("start-first").addEventListener("click", () => {
  selectedScenario = 1;
  history.back();
});
byId("start-second").addEventListener("click", () => {
  selectedScenario = 2;
  history.back();
});
byId("open-contacts-action").addEventListener("click", openContacts);
byId("open-contacts-row").addEventListener("click", openContacts);
byId("contacts-back").addEventListener("click", () => history.back());
contactsSearch.addEventListener("input", filterContacts);
contactsClear.addEventListener("click", clearContactSearch);
for (const button of [contactMom, contactsClear]) {
  button.addEventListener("pointerdown", (event) => {
    if (document.activeElement === contactsSearch) event.preventDefault();
  });
}
contactMom.addEventListener("click", startTransfer);
contactsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const matches = filterContacts();
  if (contactsSearch.value.trim() && matches === 1 && !contactMomItem.hidden) startTransfer();
});
byId("open-transfer").addEventListener("click", startTransfer);
byId("back-home").addEventListener("click", () => history.back());
byId("success-home").addEventListener("click", () => history.go(history.state?.viaContacts ? -2 : -1));

bankTrigger.addEventListener("pointerdown", (event) => {
  if (document.activeElement === amount) event.preventDefault();
});
bankTrigger.addEventListener("click", openBankPicker);
bankPicker.addEventListener("click", (event) => {
  const option = event.target.closest("[data-bank]");
  if (option) selectBank(option.dataset.bank);
  if (option || event.target === bankPicker) bankPicker.close();
});
bankPicker.addEventListener("cancel", (event) => {
  event.preventDefault();
  bankPicker.close();
});

window.addEventListener("popstate", (event) => {
  const screen = event.state?.screen;
  if (Object.hasOwn(screens, screen)) show(screen);
});

screens.transfer.addEventListener("animationend", (event) => {
  if (event.animationName !== "transfer-under" || currentScreen !== "success") return;
  screens.transfer.hidden = true;
  screens.transfer.inert = false;
  screens.transfer.classList.remove("under-status");
  stopSending();
});

quickAmounts.addEventListener("pointerdown", (event) => {
  if (document.activeElement === amount && event.target.closest("[data-amount]")) event.preventDefault();
});
quickAmounts.addEventListener("click", (event) => {
  const choice = event.target.closest("[data-amount]");
  if (!choice) return;
  digits = choice.dataset.amount;
  if (editing) amount.focus({ preventScroll: true });
  renderAmount();
  putCaretAtEnd();
});

amountRow.addEventListener("click", (event) => {
  if (event.target === amount || !screens.transfer.classList.contains("scenario-two") || amount.readOnly) return;
  amount.focus({ preventScroll: true });
  putCaretAtEnd();
});

screens.transfer.addEventListener("touchstart", (event) => {
  keyboardDismissTouch = null;
  if (event.touches.length !== 1 || document.activeElement !== amount || amountRow.contains(event.target)) return;

  const touch = event.touches[0];
  const visibleTop = viewport?.pageTop ?? window.scrollY;
  const visibleHeight = viewport?.height ?? window.innerHeight;
  if (touch.pageY - visibleTop >= visibleHeight / 2 || event.target.closest(".accounts")) {
    keyboardDismissTouch = { touch, scrollTop: visibleTop };
  }
}, { passive: true });

function dismissKeyboardFromGesture() {
  keyboardDismissTouch = null;
  amount.blur();
}

screens.transfer.addEventListener("touchmove", (event) => {
  if (!keyboardDismissTouch || event.touches.length !== 1 || document.activeElement !== amount) return;
  const start = keyboardDismissTouch.touch;
  const touch = event.touches[0];
  if (touch.identifier !== start.identifier) return;

  // Screen coordinates keep the gesture distance stable while the page scrolls.
  const vertical = Math.abs(touch.screenY - start.screenY);
  const horizontal = Math.abs(touch.screenX - start.screenX);
  if (vertical < 6 || vertical <= horizontal) return;
  if (event.cancelable) event.preventDefault();
  if (vertical >= keyboardDismissDistance) dismissKeyboardFromGesture();
}, { passive: false });

for (const event of ["touchend", "touchcancel"]) {
  screens.transfer.addEventListener(event, () => {
    const gesture = keyboardDismissTouch;
    if (!gesture) return;
    // Native scrolling can continue briefly after touch events stop.
    window.setTimeout(() => {
      if (keyboardDismissTouch === gesture) keyboardDismissTouch = null;
    }, 350);
  }, { passive: true });
}

function dismissKeyboardOnScroll() {
  if (!keyboardDismissTouch || document.activeElement !== amount) return;
  const scrollTop = viewport?.pageTop ?? window.scrollY;
  if (Math.abs(scrollTop - keyboardDismissTouch.scrollTop) >= keyboardDismissDistance) {
    dismissKeyboardFromGesture();
  }
}

amount.addEventListener("focus", () => {
  if (sendTimer !== null) {
    amount.blur();
    return;
  }
  cancelBankPickerRequest();
  if (firstKeyboardSettleTimer !== null) resetKeyboardSession();
  else clearFirstKeyboardClose();
  if (!keyboardSession || !editing) {
    const layoutHeight = document.documentElement.clientHeight;
    focusViewportHeight = viewport?.height ?? layoutHeight;
    focusHeight = Math.max(layoutHeight, focusViewportHeight);
    keyboardSession = true;
    keyboardSeen = false;
  }
  if (!editing) {
    editing = true;
    renderAmount();
  }
  syncCaret();
  scheduleKeyboardLayout();
});

amount.addEventListener("beforeinput", (event) => {
  const start = amount.selectionStart;
  if (start !== amount.selectionEnd) return;
  const value = amount.value;
  if (event.inputType === "deleteContentBackward" && /\s/.test(value[start - 1] ?? "")) {
    amount.setSelectionRange(start - 2, start);
  }
  if (event.inputType === "deleteContentForward" && /\s/.test(value[start] ?? "")) {
    amount.setSelectionRange(start, start + 2);
  }
});

amount.addEventListener("input", () => {
  const raw = amount.value;
  const rawDigits = raw.replace(/[^0-9]/g, "");
  const leadingZeros = rawDigits.match(/^0+(?=\d)/)?.[0].length ?? 0;
  const digitsBeforeCaret = raw.slice(0, amount.selectionStart).replace(/[^0-9]/g, "").length;
  digits = rawDigits.slice(leadingZeros, leadingZeros + 9);
  renderAmount();
  const caret = !digits || rawDigits === "0" ? 1 : formattedCaret(amount.value, digitsBeforeCaret - leadingZeros);
  amount.setSelectionRange(caret, caret);
  syncCaret();
});

document.addEventListener("selectionchange", () => {
  if (document.activeElement === amount) syncCaret();
});
amount.addEventListener("select", syncCaret);
amount.addEventListener("blur", () => {
  keyboardDismissTouch = null;
  if (!keyboardSeen && Number(digits) <= 0) keyboardSession = false;
  finishEntry();
});
amount.addEventListener("keydown", (event) => {
  if (event.key === "Escape") finishEntry();
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    finishEntry();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (Number(digits) <= 0) return;
  if (editing) {
    finishEntry();
    return;
  }
  if (event.submitter === send && sendTimer === null) startSending();
});

viewport?.addEventListener("resize", scheduleKeyboardLayout);
viewport?.addEventListener("scroll", scheduleKeyboardLayout);
viewport?.addEventListener("scroll", dismissKeyboardOnScroll);
window.addEventListener("scroll", dismissKeyboardOnScroll, { passive: true });
window.addEventListener("resize", scheduleKeyboardLayout);
