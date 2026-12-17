import { addSeat } from "./setup-participants";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  observeConnections,
  attachConnections,
} from "./connection-diagnostics";
test.beforeEach(async ({ page }, info) => {
  await observeConnections(page, info);
});
test.afterEach(async ({}, info) => {
  await attachConnections(info);
});
async function confirm(page: Page) {
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
}
async function action(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
  if (name !== "Check") await confirm(page);
}
async function enable(host: Page, seats = 4) {
  await host.goto("/poker/new");
  for (let i = 4; i < seats; i++) await addSeat(host, i + 1);
  await host.getByRole("button", { name: "Create table", exact: true }).click();
  await host.getByRole("button", { name: "Invite", exact: true }).click();
  await host
    .getByRole("button", { name: "Enable joining", exact: true })
    .click();
  const input = host.getByLabel("Invitation link");
  await expect(input).toBeVisible();
  return input.inputValue();
}
async function join(
  browser: Browser,
  link: string,
  name: string,
  seat: string,
  host: Page,
) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: browser.browserType().name() === "chromium",
    hasTouch: true,
  });
  const page = await context.newPage();
  await observeConnections(page, test.info());
  await page.goto(link);
  await page.getByRole("button", { name: "Join table", exact: true }).click();
  const picker = page.getByRole("combobox", {
    name: "Choose your seat",
    exact: true,
  });
  // The roster arrives over WebRTC, whose negotiation deadline is 30 seconds.
  // Allow that deadline plus rendering rather than the 15-second action timeout.
  await expect(picker).toBeVisible({ timeout: 35_000 });
  await picker.selectOption({ label: seat });
  await page.getByLabel("Your name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Request seat", exact: true }).click();
  await expect(
    page.getByText("Request delivered", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Waiting for host", { exact: true }),
  ).toBeVisible();
  await host
    .getByRole("button", { name: `Approve ${name}`, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Friday night poker", exact: true }),
  ).toBeVisible();
  return { page, context };
}
// These are real native data channels, separate IndexedDB stores, and a local SQLite-backed Worker.
test("host and two phones play, settle, correct, and close a complete hand", async ({
  page: host,
  browser,
}) => {
  test.setTimeout(300_000);
  const link = await enable(host);
  const first = await join(browser, link, "Casey", "Casey", host);
  const second = await join(browser, link, "Alex", "Alex", host);
  try {
    await host
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await expect(
      first.page.getByRole("button", { name: "Start hand", exact: true }),
    ).toBeDisabled();
    await host.getByRole("button", { name: "Start hand", exact: true }).click();
    await confirm(host);
    await expect(
      first.page.getByRole("heading", { name: "Casey’s turn" }),
    ).toBeVisible();
    await expect(
      second.page.getByRole("button", { name: "Call 10", exact: true }),
    ).toBeDisabled();
    await host.getByRole("button", { name: "Raise", exact: true }).click();
    await action(first.page, "Call 10");
    await expect(
      host.getByRole("dialog").getByRole("button", { name: /Record raise/ }),
    ).toBeDisabled();
    await expect(
      host
        .getByRole("dialog")
        .getByText(
          "The table changed. Close this action and review the updated turn.",
          { exact: true },
        ),
    ).toBeVisible();
    await host
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await expect(
      second.page.getByRole("heading", { name: "Alex’s turn" }),
    ).toBeVisible();
    await action(second.page, "Call 10");
    await action(host, "Call 5");
    await action(host, "Check");
    for (const street of ["Flop", "Turn", "River"]) {
      await expect(
        first.page.getByRole("button", {
          name: `${street} dealt`,
          exact: true,
        }),
      ).toBeDisabled();
      await host
        .getByRole("button", { name: `${street} dealt`, exact: true })
        .click();
      for (const actor of ["Jordan", "Taylor", "Casey", "Alex"]) {
        const operator =
          actor === "Casey"
            ? first.page
            : actor === "Alex"
              ? second.page
              : host;
        await expect(
          operator.getByRole("heading", { name: `${actor}’s turn` }),
        ).toBeVisible();
        await action(operator, "Check");
      }
    }
    await expect(
      second.page.getByRole("button", { name: "Enter cards", exact: true }),
    ).toBeDisabled();
    await host
      .getByRole("button", { name: "Enter cards", exact: true })
      .click();
    for (const [i, card] of ["2c", "3d", "7h", "9s", "Jc"].entries())
      await host.getByLabel(`Community card ${i + 1}`).fill(card);
    for (const [name, cards] of Object.entries({
      Alex: ["As", "Ad"],
      Jordan: ["Ks", "Kd"],
      Taylor: ["Qs", "Qd"],
      Casey: ["Ts", "Td"],
    }))
      for (const [i, card] of cards.entries())
        await host.getByLabel(`${name} card ${i + 1}`).fill(card);
    await host
      .getByRole("button", { name: "Save showdown cards", exact: true })
      .click();
    await host
      .getByRole("button", { name: "Preview payout", exact: true })
      .click();
    await expect(
      first.page.getByRole("heading", {
        name: "Review the payout",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      first.page.getByRole("button", { name: "Confirm payout", exact: true }),
    ).toBeDisabled();
    await host
      .getByRole("button", { name: "Confirm payout", exact: true })
      .click();
    await confirm(host);
    await expect(
      second.page.getByRole("heading", {
        name: "Chips settled ✓",
        exact: true,
      }),
    ).toBeVisible();
    await host.getByRole("button", { name: "Undo last change" }).click();
    await confirm(host);
    await expect(
      second.page.getByRole("heading", {
        name: "Review the payout",
        exact: true,
      }),
    ).toBeVisible();
    await host
      .getByRole("button", { name: "Confirm payout", exact: true })
      .click();
    await confirm(host);
    await host.getByRole("button", { name: "Next hand", exact: true }).click();
    await confirm(host);
    await expect(
      first.page.getByRole("heading", { name: "Alex’s turn" }),
    ).toBeVisible();
    await host.getByRole("button", { name: "End", exact: true }).click();
    await host
      .getByRole("button", { name: "End and clear table", exact: true })
      .click();
    await expect(
      first.page.getByRole("heading", { name: "Take a seat.", exact: true }),
    ).toBeVisible();
    await expect(
      second.page.getByRole("heading", { name: "Take a seat.", exact: true }),
    ).toBeVisible();
  } finally {
    await first.context.close();
    await second.context.close();
  }
});

test("phones recover after client/host refresh, freeze offline, and require approval after revocation", async ({
  page: host,
  browser,
}) => {
  test.setTimeout(240_000);
  // Deliberately lose acknowledgments, not bets. Reloading the host clears this test-only flag.
  await host.addInitScript(() => {
    const original = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (
      this: RTCDataChannel,
      data: unknown,
    ) {
      if (
        typeof data === "string" &&
        (window as Window & { dropPokerAck?: boolean }).dropPokerAck
      ) {
        const chunk = JSON.parse(data);
        if (chunk.index === 0 && JSON.parse(chunk.text).type === "ack") {
          const testWindow = window as Window & { droppedPokerAcks?: number };
          testWindow.droppedPokerAcks = (testWindow.droppedPokerAcks ?? 0) + 1;
          return;
        }
      }
      Reflect.apply(original, this, [data]);
    };
  });
  const link = await enable(host);
  const { page: phone, context } = await join(
    browser,
    link,
    "Casey",
    "Casey",
    host,
  );
  try {
    await host
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await host.getByRole("button", { name: "Start hand", exact: true }).click();
    await confirm(host);
    await phone.reload();
    await expect(
      phone.getByRole("button", { name: "Call 10", exact: true }),
    ).toBeEnabled({ timeout: 35_000 });
    await host.evaluate(() => {
      (window as Window & { dropPokerAck?: boolean }).dropPokerAck = true;
    });
    await phone.getByRole("button", { name: "Call 10", exact: true }).click();
    await confirm(phone);
    await expect(
      host.getByRole("heading", { name: "Alex’s turn" }),
    ).toBeVisible();
    await expect
      .poll(() =>
        host.evaluate(
          () =>
            (window as Window & { droppedPokerAcks?: number })
              .droppedPokerAcks ?? 0,
        ),
      )
      .toBeGreaterThanOrEqual(2);
    await phone.reload();
    // Confirm rejoin reached the old host and consumed its one retry before restarting it.
    // The fresh WebRTC channel has a 30-second negotiation deadline; this also
    // includes restoring the saved pending action after the guest refresh.
    await expect
      .poll(
        () =>
          host.evaluate(
            () =>
              (window as Window & { droppedPokerAcks?: number })
                .droppedPokerAcks ?? 0,
          ),
        { timeout: 35_000 },
      )
      .toBeGreaterThanOrEqual(3);
    await host.reload();
    await expect(
      host.getByRole("button", { name: "Resume game", exact: true }),
    ).toBeVisible();
    await expect(
      phone.getByText("Host is reviewing the recovered table", { exact: true }),
    ).toBeVisible({ timeout: 35_000 });
    await expect(
      phone.getByRole("button", { name: "Call 10", exact: true }),
    ).toBeDisabled();
    await expect(
      phone.getByText(
        /^Last table update saved on this phone(?: · Offline ready)?$/,
      ),
    ).toBeVisible();
    await expect(phone.getByRole("alert")).toHaveCount(0);
    await host
      .getByRole("button", { name: "Resume game", exact: true })
      .click();
    await expect(
      phone.getByText("Your seat: Casey", { exact: true }),
    ).toBeVisible();
    await host.getByRole("button", { name: "History", exact: true }).click();
    await expect(
      host.getByRole("dialog").getByText(/Casey called 10/),
    ).toHaveCount(1);
    await host
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await context.setOffline(true);
    await expect(
      phone.getByText("Waiting for host", { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await action(host, "Call 10");
    await context.setOffline(false);
    await phone
      .getByRole("button", { name: "Reconnect to host", exact: true })
      .click();
    await expect(
      phone.getByRole("heading", { name: "Jordan’s turn" }),
    ).toBeVisible({ timeout: 35_000 });
    await host.getByRole("button", { name: "Invite", exact: true }).click();
    await host
      .getByRole("button", { name: "Disconnect Casey", exact: true })
      .click();
    await expect(phone.getByLabel("Choose your seat")).toBeVisible();
    await phone.getByLabel("Choose your seat").selectOption({ label: "Casey" });
    await phone
      .getByRole("button", { name: "Request seat", exact: true })
      .click();
    await host
      .getByRole("button", { name: "Approve Casey", exact: true })
      .click();
    await expect(
      phone.getByText("Your seat: Casey", { exact: true }),
    ).toBeVisible();
    await host
      .getByRole("button", { name: "Close joining", exact: true })
      .click();
    await host
      .getByRole("button", { name: "Confirm close joining", exact: true })
      .click();
    await expect(
      phone.getByRole("heading", { name: "Take a seat.", exact: true }),
    ).toBeVisible();
    await expect(
      host.getByRole("heading", { name: "Jordan’s turn" }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test("ten approved phone seats receive the same authoritative hand", async ({
  page: host,
  browser,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "Ten native connections are checked once, not once per viewport.",
  );
  test.setTimeout(240_000);
  const link = await enable(host, 10);
  const phones: Awaited<ReturnType<typeof join>>[] = [];
  try {
    const names = [
      "Alex",
      "Jordan",
      "Taylor",
      "Casey",
      ...Array.from({ length: 6 }, (_, i) => `Player ${i + 5}`),
    ];
    for (const name of names)
      phones.push(await join(browser, link, name, name, host));
    await expect(host.getByText("Connected", { exact: true })).toHaveCount(10);
    await host
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await host.getByRole("button", { name: "Start hand", exact: true }).click();
    await confirm(host);
    for (const { page } of phones)
      await expect(
        page.getByRole("heading", { name: "Casey’s turn" }),
      ).toBeVisible();
    await action(phones[3].page, "Call 10");
    for (const { page } of phones)
      await expect(
        page.getByRole("heading", { name: "Player 5’s turn" }),
      ).toBeVisible();
    await host.getByRole("button", { name: "Invite", exact: true }).click();
    await host
      .getByRole("button", { name: "Close joining", exact: true })
      .click();
    await host
      .getByRole("button", { name: "Confirm close joining", exact: true })
      .click();
    for (const { page } of phones)
      await expect(
        page.getByRole("heading", { name: "Take a seat.", exact: true }),
      ).toBeVisible();
  } finally {
    for (const { context } of phones) await context.close();
  }
});

test("seat request pairs a name with a seat, survives reload, and renames only on approval", async ({
  page: host,
  browser,
}) => {
  const link = await enable(host);
  const context = await browser.newContext();
  await context.addInitScript(() => {
    let droppedHello = false;
    const original = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (
      this: RTCDataChannel,
      data: unknown,
    ) {
      if (typeof data === "string" && !droppedHello) {
        const chunk = JSON.parse(data);
        if (chunk.index === 0 && JSON.parse(chunk.text).type === "hello") {
          droppedHello = true;
          return;
        }
      }
      Reflect.apply(original, this, [data]);
    };
  });
  const phone = await context.newPage();
  await observeConnections(phone, test.info());
  try {
    await phone.goto(link);
    await expect(phone.getByLabel("Your name", { exact: true })).toHaveCount(0);
    await phone
      .getByRole("button", { name: "Join table", exact: true })
      .click();
    const picker = phone.getByRole("combobox", {
      name: "Choose your seat",
      exact: true,
    });
    await expect(picker).toBeVisible({ timeout: 35_000 });
    await picker.selectOption({ label: "Jordan" });
    await phone.getByLabel("Your name", { exact: true }).fill("Oakkar");
    await phone
      .getByRole("button", { name: "Request seat", exact: true })
      .click();
    await expect(
      host.getByRole("button", { name: "Approve Oakkar", exact: true }),
    ).toBeEnabled();
    await expect(
      host
        .getByRole("listitem")
        .filter({ hasText: "Oakkar" })
        .getByText("Jordan", { exact: true }),
    ).toBeVisible();
    await phone.reload();
    await expect(
      phone.getByRole("combobox", { name: "Choose your seat", exact: true }),
    ).toBeVisible({ timeout: 35_000 });
    await expect(phone.getByLabel("Your name", { exact: true })).toHaveValue(
      "Oakkar",
    );
    await expect(
      host.getByRole("button", { name: "Approve Oakkar", exact: true }),
    ).toBeEnabled({ timeout: 35_000 });
    await host
      .getByRole("button", { name: "Approve Oakkar", exact: true })
      .click();
    await expect(
      phone.getByText("Your seat: Oakkar", { exact: true }),
    ).toBeVisible();
    await host
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await host.getByRole("button", { name: "Start hand", exact: true }).click();
    await confirm(host);
    await action(host, "Call 10");
    await action(host, "Call 10");
    await expect(
      phone.getByRole("heading", { name: "Oakkar’s turn", exact: true }),
    ).toBeVisible();
    await action(phone, "Call 5");
    await expect(
      host.getByText("Oakkar called 5", { exact: true }),
    ).toBeVisible();
    await host.reload();
    await expect(
      host.getByRole("button", { name: "Resume game", exact: true }),
    ).toBeVisible();
    await host
      .getByRole("button", { name: "Resume game", exact: true })
      .click();
    await expect(
      phone.getByText("Your seat: Oakkar", { exact: true }),
    ).toBeVisible({ timeout: 35_000 });
  } finally {
    await context.close();
  }
});

test("a lost seat request times out before receipt, then retry waits for host approval", async ({
  page: host,
  browser,
}) => {
  const link = await enable(host);
  await host.getByRole("button", { name: "Close dialog" }).click();
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await expect(host.getByText("Joining open", { exact: true })).toBeVisible();
  await host.context().setOffline(true);
  await expect(
    host.getByText("Joining disconnected", { exact: true }),
  ).toBeVisible();
  await expect(
    host.getByRole("button", { name: "Reconnect", exact: true }),
  ).toBeEnabled();
  await host.context().setOffline(false);
  await expect(host.getByText("Joining open", { exact: true })).toBeVisible();
  const phone = await browser.newPage();
  try {
    await phone.clock.install();
    await phone.goto(link);
    await phone.evaluate(() => {
      const original = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (
        this: RTCDataChannel,
        data: unknown,
      ) {
        if (
          typeof data === "string" &&
          JSON.parse(JSON.parse(data).text).type === "request-seat"
        ) {
          RTCDataChannel.prototype.send = original;
          return;
        }
        Reflect.apply(original, this, [data]);
      };
    });
    await phone.getByRole("button", { name: "Join table" }).click();
    const picker = phone.getByLabel("Choose your seat");
    await expect(picker).toBeVisible({ timeout: 35000 });
    await picker.selectOption({ label: "Alex" });
    await phone.getByLabel("Your name").fill("Alex");
    await phone.getByRole("button", { name: "Request seat" }).click();
    await expect(phone.getByText("Sending request…")).toBeVisible();
    await phone.clock.fastForward(16000);
    await expect(phone.getByText(/timed out before delivery/)).toBeVisible();
    await expect(phone.getByText("Request delivered")).toHaveCount(0);
    await phone.getByRole("button", { name: "Retry request" }).click();
    await expect(
      phone.getByText("Request delivered", { exact: true }),
    ).toBeVisible({ timeout: 35000 });
    await expect(
      host.getByRole("button", { name: "Review 1 seat request" }),
    ).toBeVisible();
    await phone.clock.fastForward(61000);
    await expect(phone.getByText(/host approval timed out/)).toBeVisible();
    await expect(
      phone.getByRole("button", { name: "Retry request" }),
    ).toBeEnabled();
  } finally {
    await phone.close();
  }
});

test("removing a requested player cancels approval and returns the phone to seat selection", async ({
  page: host,
  browser,
}) => {
  const link = await enable(host);
  const phone = await browser.newPage();
  try {
    await phone.goto(link);
    await phone.getByRole("button", { name: "Join table" }).click();
    const picker = phone.getByLabel("Choose your seat");
    await picker.selectOption({ label: "Alex" });
    await phone.getByLabel("Your name").fill("Alex");
    await phone.getByRole("button", { name: "Request seat" }).click();
    await expect(
      host.getByRole("button", { name: "Approve Alex" }),
    ).toBeVisible();
    await host.getByRole("button", { name: "Close dialog" }).click();
    await host.getByRole("button", { name: "Table", exact: true }).click();
    await host
      .getByRole("button", { name: "Remove", exact: true })
      .first()
      .click();
    await host.getByRole("button", { name: "Confirm removal" }).click();
    await expect(phone.getByText(/seat is no longer available/)).toBeVisible();
    await expect(phone.getByText("Connected · choose a seat")).toBeVisible();
    await expect(picker).toHaveValue("");
    await expect(picker.locator("option", { hasText: "Alex" })).toHaveCount(0);
    await host.getByRole("button", { name: "Close dialog" }).click();
    await expect(
      host.getByRole("button", { name: "Review 1 seat request" }),
    ).toHaveCount(0);
    await host.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(
      host.getByRole("button", { name: "Approve Alex" }),
    ).toHaveCount(0);
  } finally {
    await phone.close();
  }
});

test("same-profile Poker guests compete, recover revoked seats and isolate negotiation failures", async ({
  page: host,
  browser,
}) => {
  const link = await enable(host);
  const context = await browser.newContext();
  await context.addInitScript(() =>
    Object.defineProperty(navigator, "locks", { value: undefined }),
  );
  try {
    const first = await context.newPage(),
      second = await context.newPage();
    for (const [phone, name] of [
      [first, "Casey"],
      [second, "Alex"],
    ] as const) {
      await phone.goto(link);
      await phone.getByRole("button", { name: "Join table" }).click();
      await phone
        .getByLabel("Choose your seat")
        .selectOption({ label: "Casey" });
      await phone.getByLabel("Your name").fill(name);
      await phone.getByRole("button", { name: "Request seat" }).click();
      await expect(phone.getByText("Request delivered")).toBeVisible();
    }
    await host.getByRole("button", { name: "Approve Casey" }).click();
    await expect(first.getByText("Your seat: Casey")).toBeVisible();
    await expect(second.getByText(/seat was taken/)).toBeVisible();
    await expect(
      host.getByRole("button", { name: "Approve Alex" }),
    ).toHaveCount(0);
    await expect(second.getByLabel("Choose your seat")).toHaveValue("");
    await second.reload();
    await expect(second.getByLabel("Choose your seat")).toHaveValue("");
    await second.getByLabel("Choose your seat").selectOption({ label: "Alex" });
    await second.getByRole("button", { name: "Request seat" }).click();
    await host.getByRole("button", { name: "Approve Alex" }).click();
    await expect(second.getByText("Your seat: Alex")).toBeVisible();
    await second.evaluate(() => sessionStorage.setItem("e2e-fail-ice", "1"));
    await second.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.includes("/ice") && sessionStorage.getItem("e2e-fail-ice")) {
          sessionStorage.removeItem("e2e-fail-ice");
          return new Response(
            JSON.stringify({ error: "Startup unavailable" }),
            {
              status: 503,
              headers: { "content-type": "application/json" },
            },
          );
        }
        return realFetch(input, init);
      };
    });
    await second.goto("about:blank");
    await host.getByRole("button", { name: "Disconnect Alex" }).click();
    await second.goto("/poker");
    await expect(second.getByRole("alert")).toHaveText("Startup unavailable");
    await second.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(second.getByText("Set up a table")).toHaveCount(0);
    await expect(second.getByText(/host disconnected your seat/)).toBeVisible({
      timeout: 35000,
    });
    await expect(second.getByRole("alert")).toHaveCount(0);
    await expect(second.getByLabel("Choose your seat")).toHaveValue("");
    await host.getByRole("button", { name: "Close dialog" }).click();
    const extra = await context.newPage();
    await extra.goto("/");
    await expect(
      extra.getByText("Shared device", { exact: true }),
    ).toBeVisible();
    await host.evaluate(() => {
      const original = RTCPeerConnection.prototype.createOffer;
      RTCPeerConnection.prototype.createOffer = function () {
        RTCPeerConnection.prototype.createOffer = original;
        throw new Error("Simulated failed offer");
      };
    });
    await extra.goto(link);
    await extra.getByRole("button", { name: "Join table" }).click();
    await expect(host.getByText(/Connection negotiation failed/)).toBeVisible();
    await expect(host.getByText("Joining open", { exact: true })).toBeVisible();
    await expect(
      host.getByRole("button", { name: "Reconnect", exact: true }),
    ).toHaveCount(0);
    await extra.getByRole("button", { name: "Reconnect to host" }).click();
    await expect(extra.getByLabel("Choose your seat")).toBeVisible({
      timeout: 35000,
    });
    await expect(host.getByText(/Connection negotiation failed/)).toHaveCount(
      0,
    );
    await host.getByRole("button", { name: "Start hand" }).click();
    await confirm(host);
    await action(first, "Call 10");
    await expect(
      host.getByText("Casey called 10", { exact: true }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
