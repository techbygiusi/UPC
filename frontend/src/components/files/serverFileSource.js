/**
 * 1.5.4: the file manager source for a server (container or VM). The explorer
 * (FileManager.jsx) is the same as for apps; only the endpoints differ.
 * admin: the administrator view of an admin-assigned server.
 */
import { serverFilesApi } from '../../services/api';
import { uploadResumableVia } from '../../services/fileTransfer';

export function serverFileSource(resourceId, { admin = false } = {}) {
  const api = serverFilesApi(resourceId, { admin });
  return {
    key: `${admin ? 'admin-' : ''}server:${resourceId}`,
    list: async (path, fresh) => (await api.list(path, fresh)).data,
    read: async (path, tail = 0) => (await api.read(path, tail)).data,
    save: async (path, content, version = '') => (await api.save(path, content, version)).data,
    mkdir: async (folder, name) => (await api.mkdir(folder, name)).data,
    rename: async (path, name) => (await api.rename(path, name)).data,
    batch: async (action, paths, target = '', overwrite = false) => (await api.batch(action, paths, target, overwrite)).data,
    search: async (path, query) => (await api.search(path, query)).data,
    upload: (folder, file, options) => uploadResumableVia(api, folder, file, options),
    ticket: async (paths, { format = 'tar.gz', inline = false } = {}) => {
      const data = (await api.ticket(paths, format, inline)).data;
      return { ...data, url: api.streamUrl(data.ticket) };
    }
  };
}
