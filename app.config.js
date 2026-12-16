const withArchitectures = require("./plugins/with-architectures");
const withAlarmSoundKeep = require("./plugins/withAlarmSoundKeep");
const withReleaseSigning = require("./plugins/withReleaseSigning");
const withGradleMemory = require("./plugins/withGradleMemory");
const withWidgets = require("./plugins/withWidgets");

const ALL_ABIS = "arm64-v8a,armeabi-v7a,x86,x86_64";
const APP_BUNDLE_ABIS = "arm64-v8a,armeabi-v7a";
const APK_ABIS = "arm64-v8a";

/**
 * Map an EAS build profile to the ABIs that build should compile. Anything
 * that isn't an explicit dev or AAB profile (including a plain CI/local APK
 * build, where EAS_BUILD_PROFILE is unset) gets the slim arm64-only APK set —
 * that's what keeps the release APK under the 50 MiB cap.
 */
function architecturesForProfile(profile) {
  if (profile === "development") return ALL_ABIS;
  if (profile === "production-bundle") return APP_BUNDLE_ABIS;
  return APK_ABIS;
}

module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...(config.plugins ?? []),
    [
      withArchitectures,
      { architectures: architecturesForProfile(process.env.EAS_BUILD_PROFILE) },
    ],
    withReleaseSigning,
    withGradleMemory,
    withAlarmSoundKeep,
    withWidgets,
  ],
});
