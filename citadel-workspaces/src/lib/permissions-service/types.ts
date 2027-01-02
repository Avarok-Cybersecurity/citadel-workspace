/**
 * Permissions Service - Types & Constants
 *
 * Permission enum, DomainPermissionEntry interface,
 * and human-readable label / category constants.
 */

/** The workspace permission: the generated citadel-workspace-types enum. */
import type { Permission } from 'citadel-workspace-client-ts';
export type { Permission };

/**
 * Permission set for a specific domain
 */
export interface DomainPermissionEntry {
  domainId: string;
  permissions: Set<Permission>;
  lastUpdated: number;
}

/**
 * Human-readable labels for permissions.
 *
 * "Human-readable" was doing a lot of work here: these were the enum names with
 * spaces inserted. "Node" is the code's word for a space, "MDX" is
 * the file format, and "Tree Structure" is the data structure — none of them
 * are things an administrator has been shown anywhere else in the product,
 * which is the permission matrix's whole audience.
 */
export const PERMISSION_LABELS: Record<Permission, string> = {
  All: 'All permissions',
  CreateNode: 'Create spaces',
  DeleteNode: 'Delete spaces',
  UpdateNode: 'Rename spaces',
  AddNode: 'Add spaces',
  EditNodeConfig: 'Change space settings',
  UpdateNodeSettings: 'Update space settings',
  ManageNodeMembers: 'Manage who is in a space',
  CreateWorkspace: 'Create workspaces',
  UpdateWorkspace: 'Update the workspace',
  DeleteWorkspace: 'Delete the workspace',
  EditWorkspaceConfig: 'Change workspace settings',
  ViewTelemetry: 'View diagnostic logs',
  Themes: 'Edit the workspace theme',
  EditTreeStructure: 'Reorganise the workspace',
  ManageNodeTypes: 'Define new kinds of space',
  ViewContent: 'View content',
  ViewMembers: 'See members',
  EditContent: 'Edit content',
  EditMdx: 'Edit documents',
  ShareSecureLinks: 'Share secure links',
  AddUsers: 'Add members',
  RemoveUsers: 'Remove members',
  BanUser: 'Ban members',
  ManageRoles: 'Manage roles',
  SendMessages: 'Send messages',
  SendWakeNotice: 'Send notifications',
  ReadMessages: 'Read messages',
  UploadFiles: 'Upload files',
  DownloadFiles: 'Download files',
  ManageDomains: 'Manage every space in the workspace',
  ConfigureSystem: 'Configure the server',
  AppInstall: 'Install apps for yourself',
  AppInstallScoped: 'Install apps for others',
  AppPublish: 'Publish apps to this workspace',
  AppManage: 'Manage installed apps',
  AppInstallAllowNodeRead: 'Let an app read pages',
  AppInstallAllowNodeWrite: 'Let an app add and move pages',
  AppInstallAllowMdEdit: 'Let an app edit documents',
  AppInstallAllowFiles: 'Let an app read and save files',
  AppInstallAllowChat: 'Let an app read and send messages',
  AppInstallAllowMembers: 'Let an app see who is here',
  AppInstallAllowStorage: 'Let an app keep its own data',
  AppInstallAllowClipboard: 'Let an app use the clipboard',
  AppInstallAllowNotifications: 'Let an app show notifications',
  AppInstallAllowHostNetwork: 'Let an app reach websites from members’ computers',
  AppInstallAllowPrivateNetwork: 'Let an app reach members’ local networks',
  AppInstallAllowPublicWeb: 'Let an app open any public web site',
  AppInstallAllowServerNetwork: 'Let an app reach websites from the server',
  AppInstallAllowInternalServe: 'Let an app offer a service to members',
  AppInstallAllowInternalCall: 'Let an app use other members’ services',
  AppInstallAllowPeerServe: 'Let an app serve members directly, device to device',
  AppInstallAllowPeerCall: 'Let an app call members’ devices directly',
  AppInstallAllowGroupTopics: 'Let an app keep its own topics with members',
  ManageExternalApps: 'Manage outside apps',
  UseExternalApps: 'Sign in to outside apps',
  ManageNetwork: 'Manage TURN servers',
  EditPublishPage: 'Edit the published page’s draft',
  PublishPage: 'Publish pages',
};

/** Every permission, in declaration order. Mirrors `Permission::ALL_VARIANTS`. */
/** Every permission: the keys of `PERMISSION_LABELS`, which the type holds to exactly the generated union. */
export const ALL_PERMISSIONS: Permission[] = Object.keys(PERMISSION_LABELS) as Permission[];

/**
 * Permission categories for UI grouping
 */
export const PERMISSION_CATEGORIES = {
  content: {
    label: 'Content',
    permissions: ['ViewContent', 'EditContent', 'EditMdx', 'ShareSecureLinks', 'EditPublishPage', 'PublishPage'],
  },
  messaging: {
    label: 'Messaging',
    permissions: ['SendMessages', 'ReadMessages', 'SendWakeNotice'],
  },
  files: {
    label: 'Files',
    permissions: ['UploadFiles', 'DownloadFiles'],
  },
  nodes: {
    label: 'Spaces',
    permissions: [
      'CreateNode',
      'UpdateNode',
      'DeleteNode',
      'AddNode',
      'EditNodeConfig',
      'UpdateNodeSettings',
      'ManageNodeMembers',
      'EditTreeStructure',
      'ManageNodeTypes',
    ],
  },
  workspace: {
    label: 'Workspace',
    permissions: [
      'CreateWorkspace',
      'UpdateWorkspace',
      'DeleteWorkspace',
      'EditWorkspaceConfig',
      'ViewTelemetry',
      'Themes',
      'ManageNetwork',
    ],
  },
  users: {
    label: 'Members',
    permissions: ['ViewMembers', 'AddUsers', 'RemoveUsers', 'BanUser', 'ManageRoles'],
  },
  admin: {
    label: 'Administration',
    permissions: ['ManageDomains', 'ConfigureSystem', 'All'],
  },
  apps: {
    label: 'Apps',
    permissions: [
      'AppInstall',
      'AppInstallScoped',
      'AppPublish',
      'AppManage',
      'AppInstallAllowNodeRead',
      'AppInstallAllowNodeWrite',
      'AppInstallAllowMdEdit',
      'AppInstallAllowFiles',
      'AppInstallAllowChat',
      'AppInstallAllowMembers',
      'AppInstallAllowStorage',
      'AppInstallAllowClipboard',
      'AppInstallAllowNotifications',
      'AppInstallAllowHostNetwork',
      'AppInstallAllowPrivateNetwork',
      'AppInstallAllowPublicWeb',
      'AppInstallAllowServerNetwork',
      'AppInstallAllowInternalServe',
      'AppInstallAllowInternalCall',
      'AppInstallAllowPeerServe',
      'AppInstallAllowPeerCall',
      'AppInstallAllowGroupTopics',
    ],
  },
  externalApps: {
    label: 'Outside apps',
    permissions: ['UseExternalApps', 'ManageExternalApps'],
  },
} as const;
