import { expect, test, type Page } from "@playwright/test";
import { addTask, createList, openTask, unique } from "./helpers";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG = Buffer.from(PNG_BASE64, "base64");

const files = (page: Page) => page.getByTestId("files");
const choose = (page: Page, name: string, buffer: Buffer) =>
  page.getByLabel("Choose files").setInputFiles({ name, mimeType: "application/octet-stream", buffer });

test.beforeEach(async ({ page }) => {
  await createList(page, unique("Files"));
  const title = unique("Has files");
  await addTask(page, title);
  await openTask(page, title);
});

test("add a picture and a PDF, preview, open and remove them", async ({ page }) => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add files" }).click();
  await (await chooser).setFiles([
    { name: "porch.png", mimeType: "image/png", buffer: PNG },
    { name: "manual.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);

  const picture = files(page).getByTestId("file").filter({ hasText: "porch.png" });
  await expect(picture).toContainText(`${PNG.length} B · Tyler`);
  const img = picture.getByRole("img", { name: "porch.png" });
  await img.scrollIntoViewIfNeeded();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);

  const pdf = files(page).getByTestId("file").filter({ hasText: "manual.pdf" });
  const link = pdf.getByRole("link", { name: "manual.pdf" });
  await expect(link).toHaveAttribute("target", "_blank");
  const opened = await page.request.get((await link.getAttribute("href"))!);
  expect(opened.headers()["content-type"]).toBe("application/pdf");
  expect(opened.headers()["content-disposition"]).toBe("inline");
  expect(await opened.body()).toEqual(PDF);
  await expect(files(page).getByTestId("upload")).toHaveCount(0);

  await page.getByRole("button", { name: "Remove porch.png" }).click();
  await expect(picture).toHaveCount(0);
  await page.reload();
  await expect(files(page).getByTestId("file")).toHaveCount(1);
  await expect(page.getByTestId("history")).toContainText("Tyler attached a file");
  await expect(page.getByTestId("history")).toContainText("Tyler removed a file");
});

test("a refused file says why, and the next one still works", async ({ page }) => {
  const problem = files(page).getByRole("alert");

  await choose(page, "setup.exe", Buffer.from("MZ"));
  await expect(problem).toContainText("Orchestra takes PDF");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(problem).toHaveCount(0);

  await choose(page, "huge.pdf", Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]));
  await expect(problem).toContainText("The limit is 10 MB");
  await page.getByRole("button", { name: "Dismiss" }).click();

  // Refused after the upload, because the contents don't match the name.
  await choose(page, "invoice.pdf", Buffer.from("<script>alert(1)</script>"));
  await expect(problem).toContainText("isn't really a PDF");
  await expect(files(page).getByTestId("file")).toHaveCount(0);

  await choose(page, "notes.md", Buffer.from("# Notes"));
  await expect(files(page).getByTestId("file")).toContainText("notes.md");
});

test("an upload that drops shows a message instead of hanging", async ({ page }) => {
  await page.route("**/api/local-files**", (route) => route.abort());
  await choose(page, "porch.png", PNG);
  await expect(files(page).getByRole("alert")).toContainText("didn't finish");
});

test("drop a file on the page, and paste a picture", async ({ page, isMobile }) => {
  test.skip(isMobile, "Mac only");
  const fire = (event: "drop" | "paste", name: string, text?: string) =>
    page.evaluate(
      ({ event, name, text, base64 }) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type: "image/png" }));
        if (text) data.setData("text/plain", text);
        const init = { bubbles: true, cancelable: true };
        document.body.dispatchEvent(
          event === "drop" ? new DragEvent("drop", { ...init, dataTransfer: data }) : new ClipboardEvent("paste", { ...init, clipboardData: data }),
        );
      },
      { event, name, text, base64: PNG_BASE64 },
    );

  await fire("drop", "dropped.png");
  await expect(files(page).getByTestId("file")).toContainText("dropped.png");
  // A paste that also carries text belongs in the notes, not in the files.
  await fire("paste", "table.png", "copied cells");
  // Finder puts the file's name on the clipboard as text next to the file.
  await fire("paste", "pasted.png", "pasted.png");
  // Accents can be stored two ways, and the name and the text don't always agree.
  await fire("paste", "caf\u00e9.png", "cafe\u0301.png");
  await expect(files(page).getByTestId("file").filter({ hasText: "pasted.png" })).toBeVisible();
  await expect(files(page).getByTestId("file")).toHaveCount(3);
});

test("removing a file that is already gone just takes it off the page", async ({ page, context }) => {
  await choose(page, "porch.png", PNG);
  await expect(files(page).getByTestId("file")).toHaveCount(1);
  const stale = await context.newPage();
  await stale.goto(page.url());
  await expect(files(stale).getByTestId("file")).toHaveCount(1);

  await page.getByRole("button", { name: "Remove porch.png" }).click();
  await expect(files(page).getByTestId("file")).toHaveCount(0);
  await stale.getByRole("button", { name: "Remove porch.png" }).click();
  await expect(files(stale).getByTestId("file")).toHaveCount(0);
  await expect(files(stale).getByRole("button", { name: "Add files" })).toBeVisible();
});

test("a lost answer to the last upload step is retried, and attaches the file once", async ({ page }) => {
  let actions = 0;
  await page.route(page.url(), async (route) => {
    // Server actions in order: start, then finish. The server saves the file, but its answer never arrives.
    if (route.request().method() === "POST" && ++actions === 2) {
      await route.fetch();
      return route.abort();
    }
    return route.fallback();
  });
  await choose(page, "porch.png", PNG);
  await expect(files(page).getByTestId("file")).toHaveCount(1);
  await expect(files(page).getByTestId("upload")).toHaveCount(0);
  expect(actions).toBe(3);
  await page.reload();
  await expect(files(page).getByTestId("file")).toHaveCount(1);
});

test("a refusal whose answer got lost still says the file was refused", async ({ page }) => {
  let actions = 0;
  await page.route(page.url(), async (route) => {
    if (route.request().method() === "POST" && ++actions === 2) {
      await route.fetch();
      return route.abort();
    }
    return route.fallback();
  });
  await choose(page, "invoice.pdf", Buffer.from("<script>alert(1)</script>"));
  await expect(files(page).getByRole("alert")).toContainText("That file was refused");
  await expect(files(page).getByTestId("file")).toHaveCount(0);
});

// Chrome puts a File on the drag when you drag a picture that is already on the page. The automated
// browser removes it before the drop, so this sends the same events by hand.
test("dragging a preview around the page doesn't attach a copy", async ({ page, isMobile }) => {
  test.skip(isMobile, "Mac only");
  await choose(page, "porch.png", PNG);
  const img = files(page).getByRole("img", { name: "porch.png" });
  await expect(img).toBeAttached();
  const drag = (events: string[], name: string) =>
    img.evaluate(
      (el, { events, name, base64 }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type: "image/png" }));
        const init = { bubbles: true, cancelable: true, dataTransfer };
        for (const type of events) el.dispatchEvent(type === "pointerdown" ? new PointerEvent(type, init) : new DragEvent(type, init));
      },
      { events, name, base64: PNG_BASE64 },
    );

  await drag(["pointerdown", "dragstart", "dragover", "drop", "dragend"], "copy.png");
  // A file from outside still lands afterwards, and it is the only new one.
  await drag(["dragover", "drop"], "outside.png");
  await expect(files(page).getByTestId("file").filter({ hasText: "outside.png" })).toBeVisible();
  await expect(files(page).getByTestId("upload")).toHaveCount(0);
  await expect(files(page).getByTestId("file")).toHaveCount(2);
});

test("file links need a sign-in", async ({ page, playwright, baseURL }) => {
  await choose(page, "private.png", PNG);
  const href = (await files(page).getByRole("link", { name: "private.png" }).first().getAttribute("href"))!;
  const anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const res = await anon.get(href, { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers()["location"]).toContain("/login");
  await anon.dispose();
});

test("add a picture to a doc while writing, without losing what's typed", async ({ page }) => {
  await page.goto("/docs");
  await page.getByLabel("New doc title").fill(unique("Has files"));
  await page.getByRole("button", { name: "Create doc" }).click();
  const body = page.getByLabel("Doc body");
  await body.fill("Before the picture");
  await choose(page, "porch.png", PNG);
  await body.pressSequentially(", and during it");
  await expect(files(page).getByTestId("file")).toContainText("porch.png");
  await expect(body).toHaveValue("Before the picture, and during it");
  await expect(page.getByTestId("save-status")).toHaveText("Saved");
  await expect(page.getByTestId("history")).toContainText("Tyler attached a file");

  await page.reload();
  await expect(page.getByTestId("doc-view")).toContainText("Before the picture, and during it");
  await page.getByRole("button", { name: "Remove porch.png" }).click();
  await expect(files(page).getByTestId("file")).toHaveCount(0);
  await expect(page.getByTestId("history")).toContainText("Tyler removed a file");
});
