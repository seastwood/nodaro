#!/usr/bin/env ruby
# Puts Apple's privacy manifest (ios/App/App/PrivacyInfo.xcprivacy) into the app:
# the App Store refuses uploads that use certain system calls without one.
#
# Part of `npm run ios:setup` and `npm run ios:add-extensions` (-w @nodaro/web).
# A script, as the Xcode project on your Mac has its own changes (the signing team):
# changing it in git too would make `git pull` refuse there.
# Needs the xcodeproj gem: gem install --user-install xcodeproj
# Safe to run again.
begin
  require 'xcodeproj'
rescue LoadError
  abort "The xcodeproj Ruby gem is missing. Install it with:\n  gem install --user-install xcodeproj\n(or sudo gem install xcodeproj), then run this again."
end

NAME = 'PrivacyInfo.xcprivacy'
project = Xcodeproj::Project.open(File.expand_path('../App/App.xcodeproj', __dir__))
app = project.targets.find { |t| t.name == 'App' } or abort 'No "App" target in the Xcode project'

unless app.resources_build_phase.files_references.any? { |f| f.respond_to?(:path) && f.path && File.basename(f.path) == NAME }
  group = project.main_group.find_subpath('App', false) or abort 'No "App" group in the Xcode project'
  ref = group.files.find { |f| f.path == NAME } || group.new_reference(NAME)
  app.resources_build_phase.add_file_reference(ref, true)
  project.save
end
puts 'Privacy manifest ready (PrivacyInfo.xcprivacy).'
