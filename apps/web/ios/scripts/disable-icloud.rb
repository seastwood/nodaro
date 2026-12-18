#!/usr/bin/env ruby
# Takes the iCloud capability off the app again – needed when signing with a
# free (Personal Team) Apple account, which can't use iCloud.
#
# Run on the Mac:  npm run ios:disable-icloud -w @nodaro/web
# (By hand instead: Xcode › App target › Signing & Capabilities › iCloud › ✕.)
begin
  require 'xcodeproj'
rescue LoadError
  abort "The xcodeproj Ruby gem is missing. Install it with:\n  gem install --user-install xcodeproj\n(or sudo gem install xcodeproj), then run this again."
end

IOS = File.expand_path('../App', __dir__)
project = Xcodeproj::Project.open(File.join(IOS, 'App.xcodeproj'))
app = project.targets.find { |t| t.name == 'App' } or abort 'No "App" target in the Xcode project'
rel = app.build_configurations.map { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] }.compact.first
if rel && File.exist?(path = File.join(IOS, rel))
  plist = Xcodeproj::Plist.read_from_path(path) || {}
  %w[com.apple.developer.icloud-container-identifiers com.apple.developer.ubiquity-container-identifiers
     com.apple.developer.icloud-services com.apple.developer.ubiquity-kvstore-identifier].each { |k| plist.delete(k) }
  Xcodeproj::Plist.write_to_path(plist, path)
end
caps = project.root_object.attributes.dig('TargetAttributes', app.uuid, 'SystemCapabilities')
caps&.delete('com.apple.iCloud')
project.save
puts 'iCloud is off for the App target (the iCloud backup setting will say it isn\'t available). Build and run from Xcode as usual.'
