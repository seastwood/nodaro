#!/usr/bin/env ruby
# Switches on iCloud for the app, for the daily backup to iCloud Drive
# (Settings › Sync & devices › iCloud backup):
#   - the iCloud capability with iCloud Documents, container iCloud.<bundle id>,
#     in App.entitlements (the same container Info.plist's NSUbiquitousContainers names)
#   - the App target signed with that entitlements file
#
# Needs a paid Apple Developer Program membership: Apple doesn't allow iCloud
# for apps signed with a free (Personal Team) account.
#
# Run on the Mac (once):  npm run ios:enable-icloud -w @nodaro/web
# Needs the xcodeproj gem: gem install --user-install xcodeproj  (or: sudo gem install xcodeproj)
# Safe to run again. (By hand instead: Xcode › App target › Signing & Capabilities ›
# + Capability › iCloud › tick iCloud Documents › container iCloud.<bundle id>.)
begin
  require 'xcodeproj'
rescue LoadError
  abort "The xcodeproj Ruby gem is missing. Install it with:\n  gem install --user-install xcodeproj\n(or sudo gem install xcodeproj), then run this again."
end

IOS = File.expand_path('../App', __dir__)
project = Xcodeproj::Project.open(File.join(IOS, 'App.xcodeproj'))
app = project.targets.find { |t| t.name == 'App' } or abort 'No "App" target in the Xcode project'

# --auto (used by `npm run ios:setup`): only if the signing team can have iCloud.
if ARGV.include?('--auto')
  require_relative 'signing_team'
  kind, team = signing_team_kind(app)
  if kind == :unknown
    puts "iCloud backup: skipped – couldn't tell whether your signing team#{team ? " (#{team})" : ''} can use iCloud yet."
    puts '  Build once from Xcode, then run this again; or if you have a paid Apple developer account: npm run ios:enable-icloud'
    exit 0
  end
  if kind == :free
    puts "iCloud backup: skipped – team #{team} is a free (Personal Team) account, which Apple doesn't allow iCloud for."
    system('ruby', File.join(__dir__, 'disable-icloud.rb'), out: File::NULL)
    exit 0
  end
end

container = 'iCloud.$(CFBundleIdentifier)' # Xcode's own spelling; = iCloud.$(PRODUCT_BUNDLE_IDENTIFIER) in Info.plist
rel = app.build_configurations.map { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] }.compact.first || 'App/App.entitlements'
path = File.join(IOS, rel)
plist = File.exist?(path) ? (Xcodeproj::Plist.read_from_path(path) || {}) : {}
add = lambda { |key, value| plist[key] = ((plist[key] || []) | [value]) }
add.call('com.apple.developer.icloud-container-identifiers', container)
add.call('com.apple.developer.ubiquity-container-identifiers', container)
add.call('com.apple.developer.icloud-services', 'CloudDocuments')
Xcodeproj::Plist.write_to_path(plist, path)

unless project.main_group.recursive_children.any? { |f| f.respond_to?(:path) && f.path && File.basename(f.path) == File.basename(rel) }
  group = project.main_group.find_subpath('App', false) || project.main_group
  group.new_reference(File.basename(rel))
end
app.build_configurations.each { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] = rel }
app.build_configurations.each { |c| c.build_settings['DEVELOPMENT_TEAM'] = ENV['TEAM'] } if ENV['TEAM']
# record the capability so Xcode shows it under Signing & Capabilities
attrs = project.root_object.attributes['TargetAttributes'] ||= {}
t = attrs[app.uuid] ||= {}
caps = t['SystemCapabilities'] ||= {}
caps['com.apple.iCloud'] = { 'enabled' => '1' }
project.save
puts "iCloud is on for the App target (#{rel})."
puts 'Next: build and run from Xcode (it registers the iCloud container for your team), then in the app: Settings › Sync & devices › iCloud backup.'
