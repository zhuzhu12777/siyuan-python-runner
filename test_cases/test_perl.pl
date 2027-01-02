# @args: perl5 siyuan
# @stdin: MIPI I3C HCI
use strict;
use warnings;

print "Perl Args: ", join(", ", @ARGV), "\n";
my $line = <STDIN>;
chomp($line) if defined $line;
print "Perl Stdin: ", (defined $line ? $line : "(none)"), "\n";
