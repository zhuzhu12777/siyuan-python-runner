# @args: ruby3 siyuan
# @stdin: hello ruby
puts "Ruby Args: #{ARGV.join(', ')}"
line = STDIN.gets&.chomp
puts "Ruby Stdin: #{line || '(none)'}"
