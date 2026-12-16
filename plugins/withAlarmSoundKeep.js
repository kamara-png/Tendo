const { withAndroidManifest } = require("@expo/config-plugins");

const KEEP_RESOURCES = [
  { name: "tendo.keep.raw.ck_alarm", resource: "@raw/ck_alarm" },
  { name: "tendo.keep.raw.ck_chime", resource: "@raw/ck_chime" },
];

/**
 * Keeps the notification sounds alive in release builds.
 *
 * expo-notifications copies assets/sounds/*.wav into res/raw at prebuild, but
 * nothing in code references them by resource id (only by runtime string), so
 * with `enableShrinkResourcesInReleaseBuilds` the Android shrinker strips
 * them from release APKs. The alarm then silently fell back to the default
 * notification tone. Resources referenced from the manifest are shrink
 * roots, so one meta-data entry per sound keeps each raw file.
 */
function withAlarmSoundKeep(config) {
  return withAndroidManifest(config, (modConfig) => {
    const application = modConfig.modResults.application?.[0];
    if (!application) return modConfig;

    application["meta-data"] = application["meta-data"] ?? [];
    for (const keep of KEEP_RESOURCES) {
      const exists = application["meta-data"].some(
        (item) => item.$?.["android:name"] === keep.name,
      );
      if (!exists) {
        application["meta-data"].push({
          $: {
            "android:name": keep.name,
            "android:resource": keep.resource,
          },
        });
      }
    }
    return modConfig;
  });
}

module.exports = withAlarmSoundKeep;
