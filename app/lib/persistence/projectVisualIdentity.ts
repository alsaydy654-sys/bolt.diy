import {
  validateProjectVisualIdentity,
  type ProjectVisualIdentity,
} from '~/lib/design-identity/identity';
import { openDatabase } from './db';

interface StoredProjectVisualIdentity {
  projectId: string;
  identity: ProjectVisualIdentity;
  updatedAt: string;
}

const STORE_NAME = 'projectVisualIdentities';

function requireDatabase(db: IDBDatabase | undefined): IDBDatabase {
  if (!db) {
    throw new Error('Project identity storage is unavailable in this environment.');
  }

  if (!db.objectStoreNames.contains(STORE_NAME)) {
    throw new Error('Project identity storage is not initialized. Reopen the database to apply migrations.');
  }

  return db;
}

/**
 * Reads the identity for one project key only. The caller must derive projectId
 * from an authorized project context; this browser-local store is not a
 * substitute for server-side tenant authorization or cross-device sync.
 */
export async function getProjectVisualIdentity(projectId: string): Promise<ProjectVisualIdentity | undefined> {
  if (!projectId.trim()) {
    throw new Error('projectId is required.');
  }

  const db = requireDatabase(await openDatabase());

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(projectId);

    request.onsuccess = () => {
      const record = request.result as StoredProjectVisualIdentity | undefined;
      if (!record) {
        resolve(undefined);
        return;
      }

      if (record.projectId !== projectId || record.identity?.projectId !== projectId) {
        reject(new Error('Stored project identity scope does not match the requested project.'));
        return;
      }

      const validation = validateProjectVisualIdentity(record.identity);
      if (!validation.valid) {
        reject(new Error(`Stored project identity is invalid: ${validation.errors.join(' ')}`));
        return;
      }

      resolve(record.identity);
    };
    request.onerror = () => reject(request.error ?? new Error('Failed to read project identity.'));
  });
}

/** Stores a validated identity under its own projectId key. */
export async function setProjectVisualIdentity(identity: ProjectVisualIdentity): Promise<void> {
  const validation = validateProjectVisualIdentity(identity);
  if (!validation.valid) {
    throw new Error(`Cannot store invalid project identity: ${validation.errors.join(' ')}`);
  }

  const db = requireDatabase(await openDatabase());

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put({
      projectId: identity.projectId,
      identity,
      updatedAt: new Date().toISOString(),
    } satisfies StoredProjectVisualIdentity);

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Failed to store project identity.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Project identity write was aborted.'));
  });
}

/** Deletes only the identity addressed by the supplied projectId. */
export async function deleteProjectVisualIdentity(projectId: string): Promise<void> {
  if (!projectId.trim()) {
    throw new Error('projectId is required.');
  }

  const db = requireDatabase(await openDatabase());

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(projectId);

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Failed to delete project identity.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Project identity deletion was aborted.'));
  });
}
