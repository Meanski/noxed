cask "noxed" do
  version "0.7.2"
  sha256 "1fb68cd921500a651a3229f6f05161d3a522a8971847ffca72256132477da1c6"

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
