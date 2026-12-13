import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { DeviceInfo } from "../../server/src/protocol.ts";
import {
	checkDeviceName,
	clearRuntime,
	isProcessAlive,
	loadRuntime,
	saveRuntime,
} from "./config.ts";

const device = (id: string, name: string): DeviceInfo => ({
	id,
	name,
	platform: "darwin",
	version: "0.2.0",
	online: false,
	delegationEnabled: false,
	lastSeen: 0,
});

test("checkDeviceName 去掉首尾空白", () => {
	assert.equal(checkDeviceName("  办公室电脑 ", "a", []), "办公室电脑");
});

test("checkDeviceName 拒绝空名称和超长名称", () => {
	assert.throws(() => checkDeviceName("   ", "a", []));
	assert.equal(checkDeviceName("x".repeat(64), "a", []).length, 64);
	assert.throws(() => checkDeviceName("x".repeat(65), "a", []));
});

test("checkDeviceName 只拒绝与其他电脑重名", () => {
	const devices = [device("a", "MacBook"), device("b", "台式机")];
	assert.equal(checkDeviceName("MacBook", "a", devices), "MacBook");
	assert.throws(() => checkDeviceName("台式机", "a", devices));
});

test("runtime 状态读写与按 PID 安全清理", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-bridge-runtime-"));
	const path = join(dir, "runtime.json");
	try {
		assert.equal(loadRuntime(path), undefined);
		saveRuntime({ pid: process.pid, piVersion: "1.10.0" }, path);
		assert.deepEqual(loadRuntime(path), {
			pid: process.pid,
			piVersion: "1.10.0",
		});
		assert.equal(isProcessAlive(process.pid), true);

		// 其他 PID 不会误删当前进程写入的 runtime 文件
		clearRuntime(process.pid + 1, path);
		assert.deepEqual(loadRuntime(path), {
			pid: process.pid,
			piVersion: "1.10.0",
		});

		clearRuntime(process.pid, path);
		assert.equal(loadRuntime(path), undefined);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
