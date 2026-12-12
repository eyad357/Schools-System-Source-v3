'use strict';

const { Menu, app, dialog } = require('electron');
const { isProd } = require('../security/security');
const licenseService = require('../license/service');

function buildMenu(mainWindow) {
  const template = [
    {
      label: 'ملف',
      submenu: [
        { label: 'خروج', role: 'quit' },
      ],
    },
    {
      label: 'الترخيص',
      submenu: [
        {
          label: 'حالة الترخيص',
          click: async () => {
            const status = licenseService.getStatus();
            dialog.showMessageBox(mainWindow, {
              title: 'حالة الترخيص',
              message: `الحالة: ${status.status}`,
              detail: [
                status.expiresAt ? `انتهاء الصلاحية: ${status.expiresAt}` : 'انتهاء الصلاحية: غير محدد',
                `معرّف الجهاز: ${status.deviceId || '-'}`,
              ].join('\n'),
            });
          },
        },
        {
          label: 'إلغاء تفعيل الترخيص',
          click: async () => {
            const { response } = await dialog.showMessageBox(mainWindow, {
              type: 'warning',
              buttons: ['إلغاء', 'إلغاء تفعيل الترخيص'],
              defaultId: 0,
              cancelId: 0,
              title: 'إلغاء تفعيل الترخيص',
              message: 'سيتم إلغاء تفعيل الترخيص على هذا الجهاز. هل تريد المتابعة؟',
            });
            if (response !== 1) return;
            const result = await licenseService.deactivate();
            if (result.error) {
              dialog.showErrorBox('تعذر إلغاء التفعيل', result.error);
            } else {
              dialog.showMessageBox(mainWindow, {
                title: 'تم إلغاء التفعيل',
                message: 'تم إلغاء تفعيل الترخيص. سيُطلب منك إعادة التفعيل عند إعادة تشغيل البرنامج.',
              });
            }
          },
        },
      ],
    },
    {
      label: 'عرض',
      submenu: isProd()
        ? [
            { label: 'تكبير/تصغير الشاشة', role: 'togglefullscreen' },
          ]
        : [
            { role: 'reload' },
            { role: 'forceReload' },
            { role: 'toggleDevTools' },
            { type: 'separator' },
            { role: 'togglefullscreen' },
          ],
    },
    {
      label: 'مساعدة',
      submenu: [
        {
          label: 'حول البرنامج',
          click: () => {
            const { dialog } = require('electron');
            dialog.showMessageBox(mainWindow, {
              title: 'حول البرنامج',
              message: 'نظام التقويم والاعتماد المدرسي',
              detail: `الإصدار ${app.getVersion()}`,
            });
          },
        },
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
}

module.exports = { buildMenu };
