import { readBuildRuns, type BuildRun } from './run-history';

type RunSummary = Pick<BuildRun, 'id' | 'startedAt' | 'status'> & { systemId:string; name:string };
let connection: Promise<IDBDatabase> | undefined;
let migrated: Promise<void> | undefined;

function summary(run: BuildRun): RunSummary {
  return { id:run.id, startedAt:run.startedAt, status:run.status, systemId:run.graph.id, name:run.graph.name };
}

function database() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mocu-build-run-archive', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('runs', { keyPath:'id' });
      request.result.createObjectStore('summaries', { keyPath:'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; migrated = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { connection = undefined; throw error; });
}

function requestValue<Value>(request: IDBRequest<Value>): Promise<Value> {
  return new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function writeRuns(db: IDBDatabase, entries: BuildRun[], onlyMissing: boolean) {
  if (!entries.length) return;
  const transaction = db.transaction(['runs','summaries'], 'readwrite');
  const runs = transaction.objectStore('runs');
  const summaries = transaction.objectStore('summaries');
  for (const run of entries) {
    const put = () => { runs.put(run); summaries.put(summary(run)); };
    if (onlyMissing) {
      const request = summaries.get(run.id);
      request.onsuccess = () => { if (!request.result) put(); };
    } else put();
  }
  await new Promise<void>((resolve,reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

async function ready() {
  const db = await database();
  await (migrated ??= writeRuns(db,readBuildRuns().filter(run => run.status !== 'running'),true)
    .catch(error => { migrated = undefined; throw error; }));
  return db;
}

export async function archiveBuildRun(run: BuildRun) {
  if (typeof indexedDB !== 'undefined') await writeRuns(await ready(),[run],false);
}

export async function listArchivedBuildRuns(systemId?: string): Promise<RunSummary[]> {
  const entries = new Map(readBuildRuns(systemId).map(run => [run.id,summary(run)]));
  if (typeof indexedDB !== 'undefined') {
    const archived = await ready().then(db => requestValue(db.transaction('summaries').objectStore('summaries').getAll()))
      .catch(() => [] as RunSummary[]);
    for (const run of archived) if (!systemId || run.systemId === systemId) entries.set(run.id,run);
  }
  return [...entries.values()].sort((left,right) => right.startedAt.localeCompare(left.startedAt));
}

export async function findArchivedBuildRun(id: string, systemId?: string): Promise<BuildRun | undefined> {
  const recent = readBuildRuns(systemId).find(run => run.id === id);
  if (typeof indexedDB === 'undefined') return recent;
  const archived: BuildRun | undefined = await ready()
    .then(db => requestValue(db.transaction('runs').objectStore('runs').get(id))).catch(() => undefined);
  return archived && (!systemId || archived.graph.id === systemId) ? archived : recent;
}

export async function prepareBuildRunArchive() {
  if (typeof indexedDB !== 'undefined') await ready();
}
