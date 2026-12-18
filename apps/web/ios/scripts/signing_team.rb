# Shared by enable-push.rb and enable-icloud.rb (--auto): can the App target's
# signing team use paid-only capabilities (push, iCloud)?
# Free Apple IDs (Personal Teams) can't; their provisioning profiles expire after
# 7 days, a paid account's after a year – so look at this Mac's profiles for the team.
# Written for the Mac's built-in Ruby 2.6 (no filter_map).
require 'date'
require 'shellwords'

# => [:paid | :free | :unknown, team or nil]
def signing_team_kind(app)
  team = ENV['TEAM'] || app.build_configurations.map { |c| c.build_settings['DEVELOPMENT_TEAM'] }.compact.first
  return [:unknown, nil] unless team
  dirs = [File.expand_path('~/Library/Developer/Xcode/UserData/Provisioning Profiles'), File.expand_path('~/Library/MobileDevice/Provisioning Profiles')]
  days = Dir.glob(dirs.map { |d| File.join(d, '*.mobileprovision') }).map do |f|
    xml = `security cms -D -i #{f.shellescape} 2>/dev/null`
    next if xml.empty?
    teams = xml.scan(%r{<key>TeamIdentifier</key>\s*<array>\s*<string>([^<]+)</string>}).flatten
    next unless teams.include?(team)
    created = xml[%r{<key>CreationDate</key>\s*<date>([^<]+)</date>}, 1]
    expires = xml[%r{<key>ExpirationDate</key>\s*<date>([^<]+)</date>}, 1]
    next unless created && expires
    (DateTime.parse(expires) - DateTime.parse(created)).to_i
  end.compact
  return [:unknown, team] if days.empty?
  [days.max <= 10 ? :free : :paid, team]
end
