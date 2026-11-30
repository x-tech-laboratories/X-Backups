// The desktop app's AppImage and Flatpak bundle, from X-App's preset.

import { electron_builder_config } from '@x-tech-laboratories/x-app/config/electron_builder'

export default electron_builder_config({
  id: 'x-backups',
  name: 'X-Backups',
  app_id: 'com.xtechlaboratories.xbackups',
  comment: 'Borg backups on your servers',
  categories: ['System', 'Archiving']
})
