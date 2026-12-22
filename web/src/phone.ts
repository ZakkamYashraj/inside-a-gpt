/**
 * A phone gets one screen that does not scroll: a slim bar, the stage, the show's buttons and the
 * text box. Everything else is in a menu. The page's own elements move, so nothing exists twice.
 */

const $ = (id: string) => document.getElementById(id)!;
const one = (selector: string) => document.querySelector<HTMLElement>(selector)!;

/** Puts back what the last call moved. */
let undo: (() => void)[] = [];

function move(node: Element, place: (node: Element) => void): void {
  const mark = document.createComment("");
  node.before(mark);
  place(node);
  undo.push(() => mark.replaceWith(node));
}

/** On its side, a phone has the controls beside the stage. A keyboard that makes the window low is not a turn. */
export function turn(phone: boolean): void {
  document.documentElement.classList.toggle("sideways", phone && matchMedia("(orientation: landscape)").matches);
}

const into = (parent: Element) => (node: Element) => parent.append(node);

export function arrange(phone: boolean): void {
  // Last moved, first put back, so that each place is still there.
  for (const back of undo.reverse()) back();
  undo = [];
  document.documentElement.classList.toggle("phone", phone);
  turn(phone);
  const tour = $("tour-start");
  tour.textContent = phone ? "Tour" : (tour.dataset.full ?? tour.textContent);
  ($("more") as HTMLDetailsElement).open = phone;
  if (!phone) return ($("menu") as HTMLDialogElement).close();

  const playback = one(".playback");
  const entry = one(".entry");
  const menu = $("menu-body");
  move(playback, (node) => $("main").after(node));
  move(entry, (node) => playback.after(node));
  move($("finish"), into(playback));
  move($("starters"), (node) => one(".composer").before(node));
  move($("status"), (node) => one(".composer").before(node));
  for (const id of ["source", "view-note"]) move($(id), into(one(".surtitle")));
  for (const node of [one(".masthead p"), $("view"), $("scenes"), $("head"), $("skip"), $("back"), $("forward"), one(".about"), one(".front"), one(".side"), $("more")]) move(node, into(menu));
}

/** The menu slides up over the page. Choosing something that changes the picture closes it. */
export function listenToMenu(): void {
  const menu = $("menu") as HTMLDialogElement;
  $("menu-open").addEventListener("click", () => menu.showModal());
  $("menu-close").addEventListener("click", () => menu.close());
  menu.addEventListener("click", (e) => {
    // A click on the dialog itself is a click beside the sheet.
    if (e.target === menu || (e.target as Element).closest("#skip, #back, #forward, #next button, .controls button")) menu.close();
  });
  menu.addEventListener("change", (e) => {
    if ((e.target as Element).closest("#view, #scenes, #head")) menu.close();
  });
}

/**
 * While the keyboard is up, the screen is what is left above it. Otherwise the page keeps the height
 * it has with the browser's toolbar showing, so that nothing jumps when the toolbar comes or goes.
 */
export function fitKeyboard(typing: boolean): void {
  const root = document.documentElement;
  root.classList.toggle("typing", typing);
  const view = window.visualViewport;
  if (typing && view) {
    root.style.setProperty("--app-height", `${view.height}px`);
    root.style.setProperty("--app-top", `${view.offsetTop}px`);
    scrollTo(0, 0);
  } else {
    root.style.removeProperty("--app-height");
    root.style.removeProperty("--app-top");
  }
}

/** The height of a line in the text box, as in phone.css. */
const LINE = 20;

/** Text that wraps fills the box with two whole lines, the last two unless someone is editing further up. */
export function showWholeLines(box: HTMLTextAreaElement): void {
  const at = box.scrollTop;
  box.classList.remove("wrapped");
  if (!document.documentElement.classList.contains("phone")) return;
  box.classList.toggle("wrapped", box.scrollHeight > box.clientHeight + 1);
  const editing = document.activeElement === box && box.selectionEnd < box.value.length;
  box.scrollTop = editing ? Math.round(at / LINE) * LINE : box.scrollHeight;
}

/** The browser scrolls the box by any amount, to follow a finger or the cursor. It comes to rest on a whole line. */
export function restOnLines(box: HTMLTextAreaElement): void {
  let still = 0;
  box.addEventListener("scroll", () => {
    clearTimeout(still);
    still = window.setTimeout(() => {
      const whole = Math.round(box.scrollTop / LINE) * LINE;
      if (box.classList.contains("wrapped") && Math.abs(box.scrollTop - whole) > 0.5) box.scrollTop = whole;
    }, 100);
  });
  // The text wraps elsewhere when the box gets wider or narrower.
  let width = 0;
  new ResizeObserver(() => {
    if (box.clientWidth === width) return;
    width = box.clientWidth;
    showWholeLines(box);
  }).observe(box);
  box.addEventListener("blur", () => showWholeLines(box));
}
