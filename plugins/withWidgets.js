const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");

/**
 * Android home-screen widgets (the app ships as a sideloaded APK; expo-widgets
 * in SDK 57 is iOS-only, so these are plain AppWidgetProviders):
 *
 *  - Tendo quick actions: buttons deep-linking into Todos/Notes/Streaks/Stats.
 *  - Tendo today: pending todos, streaks checked today, best current streak.
 *    The provider runs in the app process and reads the same AsyncStorage
 *    SQLite database ("RKStorage") the JS side writes, refreshed by the
 *    system roughly every 30 minutes (updatePeriodMillis) and on tap-through.
 *
 * Files are written at prebuild time (managed workflow, no android/ dir in
 * the repo), so this lives entirely in the config plugin.
 */

const PACKAGE = "com.kamarack.tendo";
const WIDGET_DIR = "widget";

const KOTLIN_SOURCE = [
  'package com.kamarack.tendo.widget',
  '',
  'import android.app.PendingIntent',
  'import android.appwidget.AppWidgetManager',
  'import android.appwidget.AppWidgetProvider',
  'import android.content.Context',
  'import android.content.Intent',
  'import android.database.sqlite.SQLiteDatabase',
  'import android.net.Uri',
  'import android.widget.RemoteViews',
  'import com.kamarack.tendo.R',
  'import org.json.JSONArray',
  'import java.io.File',
  'import java.time.LocalDate',
  '',
  'private fun openIntent(context: Context, path: String): PendingIntent {',
  '  val intent = Intent(Intent.ACTION_VIEW)',
  '  intent.data = Uri.parse("tendo://" + path)',
  '  intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP',
  '  val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE',
  '  return PendingIntent.getActivity(context, path.hashCode(), intent, flags)',
  '}',
  '',
  'class TendoQuickWidgetProvider : AppWidgetProvider() {',
  '  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {',
  '    for (id in ids) {',
  '      val views = RemoteViews(context.packageName, R.layout.tendo_quick_widget)',
  '      views.setOnClickPendingIntent(R.id.widget_todos, openIntent(context, ""))',
  '      views.setOnClickPendingIntent(R.id.widget_notes, openIntent(context, "notes"))',
  '      views.setOnClickPendingIntent(R.id.widget_streaks, openIntent(context, "streaks"))',
  '      views.setOnClickPendingIntent(R.id.widget_stats, openIntent(context, "statistics"))',
  '      manager.updateAppWidget(id, views)',
  '    }',
  '  }',
  '}',
  '',
  'private data class TodaySnapshot(',
  '  val pendingTodos: Int,',
  '  val streaksDone: Int,',
  '  val streaksTotal: Int,',
  '  val bestStreak: Int,',
  '  val notes: Int,',
  ')',
  '',
  'private fun currentRun(checks: Set<String>, today: LocalDate): Int {',
  '  var cursor = today',
  '  if (!checks.contains(cursor.toString())) cursor = cursor.minusDays(1)',
  '  var length = 0',
  '  while (checks.contains(cursor.toString())) {',
  '    length += 1',
  '    cursor = cursor.minusDays(1)',
  '  }',
  '  return length',
  '}',
  '',
  'private fun readSnapshot(context: Context): TodaySnapshot {',
  '  var pendingTodos = 0',
  '  var streaksDone = 0',
  '  var streaksTotal = 0',
  '  var bestStreak = 0',
  '  var notes = 0',
  '  try {',
  '    val dbFile: File = context.getDatabasePath("RKStorage")',
  '    if (dbFile.exists()) {',
  '      val db = SQLiteDatabase.openDatabase(dbFile.absolutePath, null, SQLiteDatabase.OPEN_READONLY)',
  '      try {',
  '        val today = LocalDate.now().toString()',
  '        fun readKey(key: String): String? {',
  '          val cursor = db.rawQuery("SELECT value FROM AsyncStorage WHERE key = ?", arrayOf(key))',
  '          var value: String? = null',
  '          if (cursor.moveToFirst()) value = cursor.getString(0)',
  '          cursor.close()',
  '          return value',
  '        }',
  '        readKey("habits")?.let { raw ->',
  '          val items = JSONArray(raw)',
  '          for (i in 0 until items.length()) {',
  '            val item = items.optJSONObject(i) ?: continue',
  '            val completed = if (item.has("completedDate") && !item.isNull("completedDate")) item.optString("completedDate") else null',
  '            if (completed == null) pendingTodos += 1',
  '          }',
  '        }',
  '        readKey("streaks")?.let { raw ->',
  '          val items = JSONArray(raw)',
  '          streaksTotal = items.length()',
  '          for (i in 0 until items.length()) {',
  '            val item = items.optJSONObject(i) ?: continue',
  '            val checks = mutableSetOf<String>()',
  '            val rawChecks = item.optJSONArray("checks")',
  '            if (rawChecks != null) {',
  '              for (j in 0 until rawChecks.length()) rawChecks.optString(j)?.let { checks.add(it) }',
  '            }',
  '            if (checks.contains(today)) streaksDone += 1',
  '            val run = currentRun(checks, LocalDate.now())',
  '            if (run > bestStreak) bestStreak = run',
  '          }',
  '        }',
  '        readKey("notes")?.let { raw -> notes = JSONArray(raw).length() }',
  '      } finally {',
  '        db.close()',
  '      }',
  '    }',
  '  } catch (e: Exception) {',
  '    // Widget shows its last-known/zero values rather than crashing.',
  '  }',
  '  return TodaySnapshot(pendingTodos, streaksDone, streaksTotal, bestStreak, notes)',
  '}',
  '',
  'class TendoTodayWidgetProvider : AppWidgetProvider() {',
  '  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {',
  '    val snapshot = readSnapshot(context)',
  '    for (id in ids) {',
  '      val views = RemoteViews(context.packageName, R.layout.tendo_today_widget)',
  '      views.setTextViewText(R.id.widget_today_pending, snapshot.pendingTodos.toString())',
  '      views.setTextViewText(R.id.widget_today_streaks, snapshot.streaksDone.toString() + "/" + snapshot.streaksTotal.toString())',
  '      views.setTextViewText(R.id.widget_today_best, snapshot.bestStreak.toString())',
  '      views.setTextViewText(R.id.widget_today_notes, snapshot.notes.toString())',
  '      views.setOnClickPendingIntent(R.id.widget_today_root, openIntent(context, "statistics"))',
  '      views.setOnClickPendingIntent(R.id.widget_today_streaks_cell, openIntent(context, "streaks"))',
  '      manager.updateAppWidget(id, views)',
  '    }',
  '  }',
  '}',
  '',
].join("\n");

const WIDGET_BG =
  '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">' +
  '<corners android:radius="20dp"/><solid android:color="#1F2C38"/></shape>';

const WIDGET_BTN =
  '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">' +
  '<corners android:radius="14dp"/><solid android:color="#293844"/></shape>';

const QUICK_LAYOUT = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
  android:layout_width="match_parent"
  android:layout_height="match_parent"
  android:orientation="vertical"
  android:background="@drawable/tendo_widget_bg"
  android:padding="12dp">
  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="horizontal"
    android:gravity="center_vertical">
    <ImageView
      android:layout_width="26dp"
      android:layout_height="26dp"
      android:src="@drawable/tendo_widget_logo" />
    <TextView
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:layout_marginStart="8dp"
      android:text="Tendo"
      android:textColor="#E8E6EC"
      android:textSize="16sp"
      android:textStyle="bold" />
  </LinearLayout>
  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="0dp"
    android:layout_weight="1"
    android:layout_marginTop="10dp"
    android:orientation="horizontal">
    <LinearLayout android:id="@+id/widget_todos" android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:layout_marginEnd="6dp" android:background="@drawable/tendo_widget_btn" android:gravity="center" android:orientation="vertical">
      <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="To do's" android:textColor="#E8E6EC" android:textSize="14sp" android:textStyle="bold" />
    </LinearLayout>
    <LinearLayout android:id="@+id/widget_notes" android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:layout_marginEnd="6dp" android:background="@drawable/tendo_widget_btn" android:gravity="center" android:orientation="vertical">
      <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Notes" android:textColor="#E8E6EC" android:textSize="14sp" android:textStyle="bold" />
    </LinearLayout>
    <LinearLayout android:id="@+id/widget_streaks" android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:layout_marginEnd="6dp" android:background="@drawable/tendo_widget_btn" android:gravity="center" android:orientation="vertical">
      <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Streaks" android:textColor="#E8E6EC" android:textSize="14sp" android:textStyle="bold" />
    </LinearLayout>
    <LinearLayout android:id="@+id/widget_stats" android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:background="@drawable/tendo_widget_btn" android:gravity="center" android:orientation="vertical">
      <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="Stats" android:textColor="#E8E6EC" android:textSize="14sp" android:textStyle="bold" />
    </LinearLayout>
  </LinearLayout>
</LinearLayout>
`;

function statCell(id, valueId, label) {
  return `
    <LinearLayout android:id="@+id/${id}" android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:background="@drawable/tendo_widget_btn" android:gravity="center" android:orientation="vertical" android:padding="6dp">
      <TextView android:id="@+id/${valueId}" android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="0" android:textColor="#E8E6EC" android:textSize="20sp" android:textStyle="bold" />
      <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="${label}" android:textColor="#98A4B3" android:textSize="11sp" />
    </LinearLayout>`;
}

const TODAY_LAYOUT = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
  android:id="@+id/widget_today_root"
  android:layout_width="match_parent"
  android:layout_height="match_parent"
  android:orientation="vertical"
  android:background="@drawable/tendo_widget_bg"
  android:padding="12dp">
  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="horizontal"
    android:gravity="center_vertical">
    <ImageView
      android:layout_width="26dp"
      android:layout_height="26dp"
      android:src="@drawable/tendo_widget_logo" />
    <TextView
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:layout_marginStart="8dp"
      android:text="Today in Tendo"
      android:textColor="#E8E6EC"
      android:textSize="16sp"
      android:textStyle="bold" />
  </LinearLayout>
  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="0dp"
    android:layout_weight="1"
    android:layout_marginTop="10dp"
    android:orientation="horizontal">
    ${statCell("widget_today_pending_cell", "widget_today_pending", "to do left")}
    <View android:layout_width="6dp" android:layout_height="match_parent" />
    ${statCell("widget_today_streaks_cell", "widget_today_streaks", "streaks today")}
    <View android:layout_width="6dp" android:layout_height="match_parent" />
    ${statCell("widget_today_best_cell", "widget_today_best", "day streak")}
    <View android:layout_width="6dp" android:layout_height="match_parent" />
    ${statCell("widget_today_notes_cell", "widget_today_notes", "notes")}
  </LinearLayout>
</LinearLayout>
`;

function widgetInfo(layout, description) {
  return `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
  android:minWidth="250dp"
  android:minHeight="110dp"
  android:targetCellWidth="4"
  android:targetCellHeight="2"
  android:updatePeriodMillis="1800000"
  android:initialLayout="@layout/${layout}"
  android:resizeMode="horizontal"
  android:widgetCategory="home_screen"
  android:description="${description}"
  android:previewImage="@drawable/tendo_widget_logo" />
`;
}

function writeFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

function withWidgetFiles(config) {
  return withDangerousMod(config, [
    "android",
    (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const mainDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        "app/src/main",
      );

      const ktDir = path.join(
        mainDir,
        `java/${PACKAGE.split(".").join("/")}/${WIDGET_DIR}`,
      );
      writeFile(path.join(ktDir, "TendoWidgets.kt"), KOTLIN_SOURCE);

      const resDir = path.join(mainDir, "res");
      writeFile(path.join(resDir, "drawable/tendo_widget_bg.xml"), WIDGET_BG);
      writeFile(path.join(resDir, "drawable/tendo_widget_btn.xml"), WIDGET_BTN);
      writeFile(path.join(resDir, "layout/tendo_quick_widget.xml"), QUICK_LAYOUT);
      writeFile(path.join(resDir, "layout/tendo_today_widget.xml"), TODAY_LAYOUT);
      writeFile(
        path.join(resDir, "xml/tendo_quick_widget_info.xml"),
        widgetInfo("tendo_quick_widget", "@string/app_name"),
      );
      writeFile(
        path.join(resDir, "xml/tendo_today_widget_info.xml"),
        widgetInfo("tendo_today_widget", "@string/app_name"),
      );

      const logoSource = path.join(
        projectRoot,
        "assets/images/notification-icon.png",
      );
      if (fs.existsSync(logoSource)) {
        fs.copyFileSync(
          logoSource,
          path.join(resDir, "drawable/tendo_widget_logo.png"),
        );
      }

      return modConfig;
    },
  ]);
}

function receiver(name, infoResource) {
  return {
    $: {
      "android:name": `${PACKAGE}.widget.${name}`,
      "android:label": "Tendo",
      "android:exported": "true",
    },
    "intent-filter": [
      {
        action: [
          { $: { "android:name": "android.appwidget.action.APPWIDGET_UPDATE" } },
        ],
      },
    ],
    "meta-data": [
      {
        $: {
          "android:name": "android.appwidget.provider",
          "android:resource": infoResource,
        },
      },
    ],
  };
}

function withWidgetReceivers(config) {
  return withAndroidManifest(config, (modConfig) => {
    const application = modConfig.modResults.application?.[0];
    if (!application) return modConfig;

    application["receiver"] = application["receiver"] ?? [];
    const widgets = [
      receiver("TendoQuickWidgetProvider", "@xml/tendo_quick_widget_info"),
      receiver("TendoTodayWidgetProvider", "@xml/tendo_today_widget_info"),
    ];
    for (const widget of widgets) {
      const exists = application["receiver"].some(
        (item) => item.$?.["android:name"] === widget.$["android:name"],
      );
      if (!exists) application["receiver"].push(widget);
    }
    return modConfig;
  });
}

module.exports = function withWidgets(config) {
  return withWidgetFiles(withWidgetReceivers(config));
};
