import { type APIRequestContext } from '@playwright/test';

import { test as base } from '@grafana/plugin-e2e';

/**
 * Same as the plugin-e2e `test`, except data sources made with `createDataSource` are deleted after each test.
 * The plugin-e2e fixture never deletes them, and leftovers show up in every other spec's data source lists
 * (pickers, data source variable previews) for the rest of the run.
 */
export const test = base.extend({
  createDataSource: async ({ createDataSource, grafanaAPIClient }, provide) => {
    const uids: string[] = [];
    await provide(async (args) => {
      const datasource = await createDataSource(args);
      uids.push(datasource.uid);
      return datasource;
    });
    for (const uid of uids) {
      await grafanaAPIClient.deleteDataSourceByUID(uid);
    }
  },
});

/**
 * Deletes a data source by name if it still exists, for data sources created through the UI.
 */
export async function deleteDataSourceByName(request: APIRequestContext, name: string): Promise<void> {
  const response = await request.get(`/api/datasources/name/${encodeURIComponent(name)}`);
  if (!response.ok()) {
    return;
  }
  const { uid } = await response.json();
  await request.delete(`/api/datasources/uid/${uid}`);
}
