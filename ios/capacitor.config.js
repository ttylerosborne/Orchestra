// The app is a shell around the live site, so a merge to main reaches the phone without a new build.
// ORCHESTRA_URL points a build at another server, such as http://localhost:3000 for the simulator.
/** @type {import("@capacitor/cli").CapacitorConfig} */
module.exports = {
  appId: "com.ttylerosborne.orchestra",
  appName: "Orchestra",
  webDir: "www",
  backgroundColor: "#ede6ff",
  server: { url: process.env.ORCHESTRA_URL || "https://orchestra-theta-two.vercel.app" },
  ios: { path: "." },
};
