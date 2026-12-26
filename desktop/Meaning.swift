import Foundation
import NaturalLanguage
let input = FileHandle.standardInput.readDataToEndOfFile()
let terms = try JSONDecoder().decode([String].self, from:input)
var result = [String:[String]]()
if let model = NLEmbedding.wordEmbedding(for:.english) {
 for term in terms.prefix(10) {
  result[term] = model.neighbors(for:term,maximumCount:12).map{$0.0}
 }
}
FileHandle.standardOutput.write(try JSONEncoder().encode(result))
