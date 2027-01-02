# @args: Rscript siyuan
args <- commandArgs(trailingOnly = TRUE)
nums <- c(10, 20, 30, 40, 50)
cat("R Args:", paste(args, collapse = ", "), "\n")
cat("Mean:", mean(nums), "SD:", round(sd(nums), 4), "\n")
