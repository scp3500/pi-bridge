import { jsonError, notFound } from "./http.ts";
import { hashToken, newToken, randomId, registryOf, toHex } from "./stubs.ts";

const TRANSFER_MAX_BYTES = 25_000_000;
export const TRANSFER_ID_PATTERN = /^[a-f0-9]{32}$/;
const TOKEN_TTL_MS = 10 * 60_000;
const FILE_TTL_MS = 24 * 60 * 60_000;
const encoder = new TextEncoder();

interface TransferMetadata {
	userId: string;
	fileName: string;
	uploadedAt: number;
	size?: number;
	tokenHash?: string;
	downloadSecret?: string;
}

function objectKey(fileId: string): string {
	return `transfers/${fileId}`;
}

function fileUrl(origin: string, fileId: string): URL {
	const url = new URL(`/transfers/${fileId}`, origin);
	url.protocol = "https:";
	return url;
}

async function readMetadata(
	kv: KVNamespace,
	key: string,
): Promise<TransferMetadata | null> {
	const { value, metadata } = await kv.getWithMetadata<TransferMetadata>(
		key,
		"stream",
	);
	await value?.cancel();
	return metadata;
}

export async function createUpload(
	kv: KVNamespace,
	origin: string,
	userId: string,
	fileName: string,
) {
	const fileId = randomId(16);
	const token = newToken();
	const tokenHash = await hashToken(token);
	const uploadedAt = Date.now();
	const metadata: TransferMetadata = {
		userId,
		fileName,
		uploadedAt,
		tokenHash,
	};
	await kv.put(objectKey(fileId), new Uint8Array(0), {
		expirationTtl: Math.ceil(TOKEN_TTL_MS / 1000),
		metadata,
	});
	return {
		file_id: fileId,
		upload_url: fileUrl(origin, fileId).href,
		upload_token: token,
		expires_at: new Date(uploadedAt + TOKEN_TTL_MS).toISOString(),
		max_bytes: TRANSFER_MAX_BYTES,
		instructions:
			"向 upload_url 发 PUT 请求，请求头为 Authorization: Bearer <upload_token> 和 Content-Length: <文件字节数>。请求体直接发送原始文件，例如用 curl --upload-file <文件路径>（Windows PowerShell 请使用 curl.exe --upload-file <文件路径>）并加上 Authorization 请求头。上传成功后从 JSON 响应取 download_url。请勿把上传令牌转发给接收方。",
	};
}

export async function getDownloadLink(
	kv: KVNamespace,
	origin: string,
	userId: string,
	fileId: string,
) {
	const meta = await readMetadata(kv, objectKey(fileId));
	const secret = meta?.downloadSecret;
	if (
		!meta ||
		!secret ||
		meta.userId !== userId ||
		fileExpiresAt(meta.uploadedAt) <= Date.now()
	) {
		return undefined;
	}
	return downloadLink(origin, fileId, meta.uploadedAt, secret);
}

export async function expireFile(
	kv: KVNamespace,
	userId: string,
	fileId: string,
): Promise<boolean> {
	const key = objectKey(fileId);
	const meta = await readMetadata(kv, key);
	if (meta?.userId !== userId) {
		return false;
	}
	await kv.delete(key);
	return true;
}

/** 仅删除尚未完成上传的占位槽，避免误删已经上传完成的文件。 */
export async function expireUploadSlot(
	kv: KVNamespace,
	userId: string,
	fileId: string,
): Promise<boolean> {
	const key = objectKey(fileId);
	const meta = await readMetadata(kv, key);
	if (
		meta?.userId !== userId ||
		!meta.tokenHash ||
		meta.downloadSecret
	) {
		return false;
	}
	await kv.delete(key);
	return true;
}

export async function handleTransfer(
	request: Request,
	env: Env,
	url: URL,
	fileId: string,
): Promise<Response> {
	if (url.protocol !== "https:") {
		return jsonError("请使用 HTTPS 上传或下载文件", 400);
	}
	switch (request.method) {
		case "PUT":
			return upload(request, env, url.origin, fileId);
		case "GET":
			return download(env, url, fileId);
		default:
			return new Response(null, {
				status: 405,
				headers: { Allow: "GET, PUT" },
			});
	}
}

async function upload(
	request: Request,
	env: Env,
	origin: string,
	fileId: string,
): Promise<Response> {
	const token = request.headers
		.get("Authorization")
		?.match(/^Bearer ([a-z0-9]{32})$/i)?.[1];
	if (!token) {
		return jsonError("请提供上传令牌", 401);
	}
	const key = objectKey(fileId);
	const kv = env.TRANSFER_FILES;
	const slot = await readMetadata(kv, key);
	const { userId, fileName, tokenHash, downloadSecret: existingSecret } =
		slot ?? {};
	if (
		!slot ||
		!userId ||
		!fileName ||
		!tokenHash ||
		existingSecret ||
		slot.uploadedAt + TOKEN_TTL_MS <= Date.now() ||
		(await hashToken(token)) !== tokenHash ||
		!(await registryOf(env).isActiveUser(userId))
	) {
		return jsonError("上传令牌无效、已使用或已过期，请重新申请上传", 403);
	}
	const contentLength = request.headers.get("Content-Length");
	if (!contentLength || !/^\d+$/.test(contentLength)) {
		return jsonError("请提供文件的 Content-Length 后重试", 411);
	}
	if (Number(contentLength) > TRANSFER_MAX_BYTES) {
		return jsonError(
			`文件超过 ${TRANSFER_MAX_BYTES / 1_000_000} MB，请改走 QQ 发送或缩小文件后重试`,
			413,
		);
	}
	const body = await request.arrayBuffer();
	if (body.byteLength > TRANSFER_MAX_BYTES) {
		return jsonError(
			`文件超过 ${TRANSFER_MAX_BYTES / 1_000_000} MB，请改走 QQ 发送或缩小文件后重试`,
			413,
		);
	}
	const uploadedAt = Date.now();
	const downloadSecret = newToken();
	const metadata: TransferMetadata = {
		userId,
		fileName,
		uploadedAt,
		size: body.byteLength,
		downloadSecret,
	};
	await kv.put(key, body, {
		expirationTtl: Math.ceil(FILE_TTL_MS / 1000),
		metadata,
	});
	return Response.json(
		await downloadLink(origin, fileId, uploadedAt, downloadSecret),
		{ status: 201, headers: { "Cache-Control": "no-store" } },
	);
}

function fileExpiresAt(uploadedAt: number): number {
	return uploadedAt + FILE_TTL_MS;
}

async function signDownload(secret: string, expires: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signature = await crypto.subtle.sign(
		"HMAC",
		key,
		encoder.encode(expires),
	);
	return toHex(new Uint8Array(signature));
}

async function downloadLink(
	origin: string,
	fileId: string,
	uploadedAt: number,
	secret: string,
) {
	const fileExpiry = fileExpiresAt(uploadedAt);
	const expires = Math.min(Date.now() + TOKEN_TTL_MS, fileExpiry);
	const url = fileUrl(origin, fileId);
	url.searchParams.set("expires", String(expires));
	url.searchParams.set(
		"signature",
		await signDownload(secret, String(expires)),
	);
	return {
		file_id: fileId,
		download_url: url.href,
		download_expires_at: new Date(expires).toISOString(),
		file_expires_at: new Date(fileExpiry).toISOString(),
	};
}

async function download(env: Env, url: URL, fileId: string): Promise<Response> {
	const expires = url.searchParams.get("expires");
	const signature = url.searchParams.get("signature");
	if (
		!expires ||
		!/^\d+$/.test(expires) ||
		Number(expires) <= Date.now() ||
		!signature ||
		!/^[a-f0-9]{64}$/.test(signature)
	) {
		return notFound();
	}
	const key = objectKey(fileId);
	const kv = env.TRANSFER_FILES;
	const { value, metadata } = await kv.getWithMetadata<TransferMetadata>(
		key,
		"stream",
	);
	const { userId, downloadSecret: secret } = metadata ?? {};
	if (
		!value ||
		!metadata ||
		!userId ||
		!secret ||
		fileExpiresAt(metadata.uploadedAt) <= Date.now() ||
		!crypto.subtle.timingSafeEqual(
			encoder.encode(signature),
			encoder.encode(await signDownload(secret, expires)),
		) ||
		!(await registryOf(env).isActiveUser(userId))
	) {
		await value?.cancel();
		return notFound();
	}
	const headers: Record<string, string> = {
		"Cache-Control": "private, no-store",
		"Content-Type": "application/octet-stream",
		"Content-Disposition": attachmentName(metadata.fileName ?? "download"),
		"X-Content-Type-Options": "nosniff",
	};
	if (metadata.size !== undefined) {
		headers["Content-Length"] = String(metadata.size);
	}
	return new Response(value, { headers });
}

function attachmentName(name: string): string {
	const ascii = name.replace(/[^a-z0-9_. -]/gi, "_");
	const encoded = encodeURIComponent(name.toWellFormed()).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16)}`,
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
