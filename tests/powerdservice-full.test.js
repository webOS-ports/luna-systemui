// Checks when PowerdService.js opens "Device May Not Charge" (NotChargingAlert).
// It is for a charger too weak to charge from: connected, and not charging.
// A full battery on a charger is not that, and batteryd says so with "Full";
// before this a full battery could raise the alert
// (webOS-ports/meta-webos-ports#858).
// Run with: node tests/powerdservice-full.test.js
//
// PowerdService.js is loaded into a sandbox with just enough of enyo to
// capture the kind it declares. Timers are faked, so the alert's two second
// delay is stepped through by hand, and enyo.windows knows the windows opened
// so far by name, as the real one does.
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function load() {
	const kinds = {};
	const open = [];      // windows open now, by name
	const opened = [];    // every popup ever opened
	const closed = [];
	const banners = [];
	const timers = new Map();
	let nextTimer = 1;
	const sandbox = {
		$L: (s) => s,
		setTimeout: (fn, ms) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; },
		clearTimeout: (id) => { timers.delete(id); },
		enyo: {
			kind: (def) => { kinds[def.name] = def; },
			bind: (obj, name) => () => obj[name](),
			Component: function () {},
			PalmService: function () {},
			application: {
				getTelephonyService: () => ({ getOnActiveCall: () => false }),
				getSysUpdateService: () => ({
					getMinBatThresholdForUpdate: () => 20,
					closeAllUpdateAlerts: () => {},
					updateBatteryLevelInAlert: () => {},
				}),
			},
			windows: {
				fetchWindow: (name) => {
					if (open.indexOf(name) === -1)
						return undefined;
					return { close: () => { open.splice(open.indexOf(name), 1); closed.push(name); } };
				},
				openPopup: (url, name) => { open.push(name); opened.push(name); },
				addBannerMessage: (text) => { banners.push(text); },
			},
		},
	};
	vm.createContext(sandbox);
	const src = fs.readFileSync(path.join(__dirname, "..", "data", "PowerdService.js"), "utf8");
	vm.runInContext(src, sandbox);
	const obj = Object.assign(Object.create(kinds.PowerdService), {
		isCharging: false,
		chargingBannerShown: false,
		notChargingAlertShown: false,
		notChargingAlertTimer: undefined,
		batteryLevel: 100,
	});
	// Let every pending timer fire, as after the alert's delay has passed.
	const elapse = () => {
		const due = Array.from(timers.values());
		timers.clear();
		due.forEach((t) => t.fn());
	};
	const status = (fields) => obj.handleChargerStatus(null, Object.assign({
		DockConnected: false, DockPower: false, DockSerialNo: "NULL",
		USBConnected: false, USBName: "none", Charging: false, Full: false, connected: false,
	}, fields));
	return { obj, open, opened, closed, banners, timers, elapse, status };
}

const WALL = { USBConnected: true, USBName: "wall", connected: true };
const PC = { USBConnected: true, USBName: "pc", connected: true };
const DOCK = { DockConnected: true, DockPower: true, connected: true };

let failed = 0;
function test(name, fn) {
	try { fn(); console.log("ok   " + name); }
	catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); }
}

// What batteryd sends for #858 now: Charging stays set, Full beside it.
test("full battery on a wall charger: no alert, charging banner once", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: true, Full: true }));
	t.elapse();
	t.status(Object.assign({}, WALL, { Charging: true, Full: true }));
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
	assert.deepStrictEqual(t.banners, ["Charging Battery"]);
	assert.strictEqual(t.obj.isCharging, true);
});

// A supply that delivers nothing to a battery that is full is not a weak one.
test("full battery, charger not charging it: no alert", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: true }));
	assert.strictEqual(t.timers.size, 0);
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
	assert.strictEqual(t.obj.notChargingAlertShown, false);
});

test("full battery on a dock that is not charging it: no alert", () => {
	const t = load();
	t.status(Object.assign({}, DOCK, { Charging: false, Full: true }));
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
});

// The alert still does what it is for.
test("weak charger, battery not full: alert after the delay, once", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	assert.deepStrictEqual(t.opened, []);
	t.elapse();
	assert.deepStrictEqual(t.opened, ["NotChargingAlert"]);
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	t.elapse();
	assert.deepStrictEqual(t.opened, ["NotChargingAlert"]);
});

// A batteryd that does not send "Full" at all behaves as before.
test("no Full field: a connected charger that is not charging still warns", () => {
	const t = load();
	t.obj.handleChargerStatus(null, {
		DockConnected: false, DockPower: false, DockSerialNo: "NULL",
		USBConnected: true, USBName: "wall", Charging: false, connected: true,
	});
	t.elapse();
	assert.deepStrictEqual(t.opened, ["NotChargingAlert"]);
});

test("a PC port that is not charging: never an alert", () => {
	const t = load();
	t.status(Object.assign({}, PC, { Charging: false, Full: false }));
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
});

test("battery fills while the alert is still pending: it never opens", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	assert.strictEqual(t.timers.size, 1);
	t.status(Object.assign({}, WALL, { Charging: false, Full: true }));
	assert.strictEqual(t.timers.size, 0);
	assert.strictEqual(t.obj.notChargingAlertTimer, undefined);
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
});

test("battery fills while the alert is open: it closes", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	t.elapse();
	assert.deepStrictEqual(t.open, ["NotChargingAlert"]);
	t.status(Object.assign({}, WALL, { Charging: false, Full: true }));
	assert.deepStrictEqual(t.open, []);
	assert.deepStrictEqual(t.closed, ["NotChargingAlert"]);
});

test("full, then the level drops on a charger too weak to hold it: alert", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: true }));
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	t.elapse();
	assert.deepStrictEqual(t.opened, ["NotChargingAlert"]);
});

test("charging starts while the alert is pending: it never opens", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	t.status(Object.assign({}, WALL, { Charging: true, Full: false }));
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
	assert.deepStrictEqual(t.banners, ["Charging Battery"]);
});

test("unplugged with the alert open: it closes and may show again", () => {
	const t = load();
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	t.elapse();
	t.status({});
	assert.deepStrictEqual(t.open, []);
	assert.strictEqual(t.obj.notChargingAlertShown, false);
	t.status(Object.assign({}, WALL, { Charging: false, Full: false }));
	t.elapse();
	assert.deepStrictEqual(t.opened, ["NotChargingAlert", "NotChargingAlert"]);
});

// Nothing plugged in: "Full" is never set there, and would not matter if it were.
test("no charger: no alert, no banner", () => {
	const t = load();
	t.status({});
	t.status({ Full: true });
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
	assert.deepStrictEqual(t.banners, []);
});

test("a dock the device is not seated on: no alert", () => {
	const t = load();
	t.status({ DockConnected: true, DockPower: false, Full: true, connected: true });
	t.status({ DockConnected: true, DockPower: false, Full: false, connected: true });
	t.elapse();
	assert.deepStrictEqual(t.opened, []);
});

if (failed) {
	console.log(failed + " failed");
	process.exit(1);
}
