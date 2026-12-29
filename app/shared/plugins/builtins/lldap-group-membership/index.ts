import type { Plugin, ProvisioningTemplate } from "~/shared/plugins/contracts"
import { manifest } from "./manifest"

const provisioningTemplates: ReadonlyArray<ProvisioningTemplate> = [
  {
    appSlug: "nextcloud",
    config: { viewerGroup: "nextcloud-user", editorGroup: "nextcloud-user", adminGroup: "nextcloud-admin" },
    mappings: { viewer: "nextcloud-user", editor: "nextcloud-user", admin: "nextcloud-admin" },
  },
  {
    appSlug: "gitea",
    config: { viewerGroup: "gitea-user", editorGroup: "gitea-user", adminGroup: "gitea-admin" },
    mappings: { viewer: "gitea-user", editor: "gitea-user", admin: "gitea-admin" },
  },
  {
    appSlug: "immich",
    config: { viewerGroup: "immich-user", editorGroup: "immich-user", adminGroup: "immich-user" },
    mappings: { viewer: "immich-user", editor: "immich-user", admin: "immich-user" },
  },
  {
    appSlug: "seerr",
    config: { viewerGroup: "seerr-user", editorGroup: "seerr-user", adminGroup: "seerr-user" },
    mappings: { viewer: "seerr-user", editor: "seerr-user", admin: "seerr-user" },
  },
  {
    appSlug: "sonarr",
    config: { viewerGroup: "arr-user", editorGroup: "arr-user", adminGroup: "arr-user" },
    mappings: { viewer: "arr-user", editor: "arr-user", admin: "arr-user" },
  },
  {
    appSlug: "radarr",
    config: { viewerGroup: "arr-user", editorGroup: "arr-user", adminGroup: "arr-user" },
    mappings: { viewer: "arr-user", editor: "arr-user", admin: "arr-user" },
  },
  {
    appSlug: "prowlarr",
    config: { viewerGroup: "arr-user", editorGroup: "arr-user", adminGroup: "arr-user" },
    mappings: { viewer: "arr-user", editor: "arr-user", admin: "arr-user" },
  },
  {
    appSlug: "qbittorrent",
    config: { viewerGroup: "arr-user", editorGroup: "arr-user", adminGroup: "arr-user" },
    mappings: { viewer: "arr-user", editor: "arr-user", admin: "arr-user" },
  },
]

export const lldapGroupMembershipPlugin: Plugin = {
  manifest,
  provisioningTemplates,
}
