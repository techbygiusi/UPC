/**
 * 1.5.3: where the file manager gets its data from. The explorer (FileManager.jsx) only
 * talks to a "source" with these functions, so apps, containers and VMs can share it.
 * This one is the source for an App Store installation.
 */
import { userApi } from '../../services/api';
import { uploadResumable } from '../../services/fileTransfer';

export function appFileSource(deploymentId) {
  const id = deploymentId;
  return {
    key: `app:${id}`,
    list: async (path, fresh) => (await userApi.listAppFiles(id, path, fresh)).data,
    read: async (path, tail = 0) => (await userApi.readAppFile(id, path, tail)).data,
    save: async (path, content, version = '') => (await userApi.saveAppFile(id, path, content, version)).data,
    mkdir: async (folder, name) => (await userApi.createAppFolder(id, folder, name)).data,
    rename: async (path, name) => (await userApi.renameAppFile(id, path, name)).data,
    batch: async (action, paths, target = '', overwrite = false) => (await userApi.batchAppFiles(id, action, paths, target, overwrite)).data,
    search: async (path, query) => (await userApi.searchAppFiles(id, path, query)).data,
    upload: (folder, file, options) => uploadResumable(id, folder, file, options),
    ticket: async (paths, { format = 'tar.gz', inline = false } = {}) => {
      const data = (await userApi.createAppDownloadTicket(id, paths, format, inline)).data;
      return { ...data, url: userApi.appDownloadUrl(id, data.ticket) };
    },
    restart: async () => (await userApi.restartAppFromFiles(id)).data
  };
}
