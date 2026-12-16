const ROLE_DEFINITIONS = Object.freeze({
  viewer: Object.freeze({
    key: 'viewer',
    label: 'View only',
    permissions: Object.freeze({ view: true, power: false, console: false, resize: false, backups: false, publicAccess: false, credentials: false, serviceLinks: false, serviceIp: false, share: false, autostart: false, delete: false, files: false })
  }),
  operator: Object.freeze({
    key: 'operator',
    label: 'Operator',
    permissions: Object.freeze({ view: true, power: true, console: false, resize: false, backups: false, publicAccess: false, credentials: false, serviceLinks: false, serviceIp: false, share: false, autostart: false, delete: false, files: false })
  }),
  console: Object.freeze({
    key: 'console',
    label: 'Console operator',
    permissions: Object.freeze({ view: true, power: true, console: true, resize: false, backups: false, publicAccess: false, credentials: false, serviceLinks: false, serviceIp: false, share: false, autostart: false, delete: false, files: true })
  }),
  manager: Object.freeze({
    key: 'manager',
    label: 'Resource manager',
    permissions: Object.freeze({ view: true, power: true, console: true, resize: true, backups: true, publicAccess: false, credentials: false, serviceLinks: false, serviceIp: false, share: false, autostart: false, delete: false, files: true })
  }),
  full: Object.freeze({
    key: 'full',
    label: 'Full access',
    permissions: Object.freeze({ view: true, power: true, console: true, resize: true, backups: true, publicAccess: true, credentials: true, serviceLinks: true, serviceIp: true, share: true, autostart: true, delete: false, files: true })
  })
});

const OWNER_PERMISSIONS = Object.freeze({
  view: true,
  power: true,
  console: true,
  resize: true,
  backups: true,
  publicAccess: true,
  credentials: true,
  serviceLinks: true,
  serviceIp: true,
  share: true,
  autostart: true,
  delete: true,
  // 1.5.4: file manager (Self-service: owner and roles with console access)
  files: true
});

function roleDefinition(role) {
  return ROLE_DEFINITIONS[String(role || '').trim().toLowerCase()] || null;
}

function listShareRoles() {
  return Object.values(ROLE_DEFINITIONS).map((entry) => ({
    key: entry.key,
    label: entry.label,
    permissions: { ...entry.permissions }
  }));
}

function resourceAccessForRow(row, userId) {
  const selfService = !!row?.provisioned_id;
  const ownerId = row?.provisioned_user_id ?? row?.user_id;
  const isOwner = selfService && String(ownerId || '') === String(userId || '');

  // 1.5.51: "Only for me": the administrator owns everything in the user view.
  if (Number(row?.personal_owner) === 1) {
    return { isSelfService: selfService, isOwner: true, role: 'owner', roleLabel: 'Owner', permissions: { ...OWNER_PERMISSIONS } };
  }

  if (isOwner) {
    return {
      isSelfService: true,
      isOwner: true,
      role: 'owner',
      roleLabel: 'Owner',
      permissions: { ...OWNER_PERMISSIONS }
    };
  }

  if (selfService && row?.share_role) {
    const role = roleDefinition(row.share_role);
    if (role) {
      return {
        isSelfService: true,
        isOwner: false,
        role: role.key,
        roleLabel: role.label,
        permissions: { ...role.permissions }
      };
    }
  }

  // Existing administrator-assigned direct/group services keep their historic
  // behaviour. The new role system applies only to user-created Self-service
  // services and therefore does not change legacy assignments.
  return {
    isSelfService: selfService,
    isOwner: false,
    role: selfService ? 'viewer' : 'assigned',
    roleLabel: selfService ? 'View only' : 'Assigned',
    permissions: selfService
      ? { ...ROLE_DEFINITIONS.viewer.permissions, share: false, autostart: false, delete: false, files: false }
      : {
          view: true,
          power: true,
          console: true,
          resize: false,
          backups: true,
          publicAccess: false,
          credentials: false,
          serviceLinks: false,
          serviceIp: false,
          share: false,
          autostart: false,
          delete: false,
          // 1.5.4: decided by the administrator per resource (file_manager_enabled)
          files: false
        }
  };
}

function hasResourcePermission(row, userId, permission) {
  return resourceAccessForRow(row, userId).permissions?.[permission] === true;
}

module.exports = {
  ROLE_DEFINITIONS,
  OWNER_PERMISSIONS,
  roleDefinition,
  listShareRoles,
  resourceAccessForRow,
  hasResourcePermission
};
