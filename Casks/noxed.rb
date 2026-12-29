cask "noxed" do
  version "0.7.1"
  sha256 "264d5858abd2457496e261a98152f5c1d82e3ac0d3dc74ef7476cd8233b6c75d"

  url "https://github.com/Meanski/noxed/releases/download/v#{version}/noxed-#{version}-arm64.dmg",
      verified: "github.com/Meanski/noxed/"
  name "noxed"
  desc "SSH, SFTP, RDP, database, Redis, Docker and Kubernetes client"
  homepage "https://noxed.app/"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on arch: :arm64
  depends_on macos: :ventura

  app "noxed.app"

  zap trash: [
    "~/Library/Application Support/noxed",
    "~/Library/Logs/noxed",
    "~/Library/Preferences/app.noxed.plist",
    "~/Library/Saved Application State/app.noxed.savedState",
  ]
end
