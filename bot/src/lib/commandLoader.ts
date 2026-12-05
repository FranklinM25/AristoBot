import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { BaseCommand } from '../types';

interface ModuleWithDefault {
  default?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Accepts runnable TypeScript/JavaScript command files while excluding
 * TypeScript declaration files (`.d.ts`) and source maps (`.map`).
 */
export function isRunnableCommandFile(fileName: string): boolean {
  if (/\.d\.[cm]?ts$/i.test(fileName) || fileName.endsWith('.map')) {
    return false;
  }
  return fileName.endsWith('.ts') || fileName.endsWith('.js');
}

/**
 * Unwraps single or double `.default` wrappers produced when dynamic `import()`
 * loads CommonJS-compiled modules in Node.js or `tsx` in development.
 */
export function unwrapDefaultExport(imported: unknown): unknown {
  let current: unknown = imported;

  for (let depth = 0; depth < 2; depth += 1) {
    if (isRecord(current) && 'default' in current) {
      const candidate = (current as ModuleWithDefault).default;
      if (candidate !== undefined) {
        current = candidate;
        continue;
      }
    }
    break;
  }

  return current;
}

export function isBaseCommand(value: unknown): value is BaseCommand {
  return (
    isRecord(value) &&
    'data' in value &&
    isRecord(value.data) &&
    typeof value.execute === 'function'
  );
}

/**
 * Discovers, dynamically imports, and validates all slash command modules
 * located under subdirectories of `commandsRootDir`.
 */
export async function discoverCommands(
  commandsRootDir: string,
): Promise<BaseCommand[]> {
  if (!fs.existsSync(commandsRootDir)) {
    console.warn(`[WARNING] Commands directory not found at ${commandsRootDir}.`);
    return [];
  }

  const entries = fs.readdirSync(commandsRootDir, { withFileTypes: true });
  const commandFolders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  const loadedCommands: BaseCommand[] = [];

  for (const folder of commandFolders) {
    const commandsPath = path.join(commandsRootDir, folder);
    const commandFiles = fs
      .readdirSync(commandsPath)
      .filter(isRunnableCommandFile);

    for (const file of commandFiles) {
      const filePath = path.join(commandsPath, file);
      const fileUrl = pathToFileURL(filePath).href;
      const imported: unknown = await import(fileUrl);
      const command = unwrapDefaultExport(imported);

      if (isBaseCommand(command)) {
        loadedCommands.push(command);
      } else {
        console.warn(
          `[WARNING] The command at ${filePath} is missing a required "data" or "execute" property.`,
        );
      }
    }
  }

  return loadedCommands;
}
