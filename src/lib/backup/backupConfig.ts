const MIB = 1024 * 1024;

export const CHUNK_BYTES = 4 * MIB;

export const MAX_ARCHIVE_BYTES = 1024 * MIB;

export const MAX_DB_BYTES = 128 * MIB;

export const MAX_UPLOAD_ENTRY_BYTES = 26 * MIB;

export const MAX_MANIFEST_BYTES = 16 * MIB;

export const MAX_ENTRIES = 50_002;

export const MAX_TOTAL_UNCOMPRESSED_BYTES = Math.floor(1.25 * 1024 * MIB);

export const SAFETY_KEEP = 2;

export const OPERATION_IDLE_MS = 60 * 60 * 1000;

export const EXPORT_READY_MS = 10 * 60 * 1000;

export const PASSPHRASE_MIN = 12;

export const PASSPHRASE_MAX = 256;
