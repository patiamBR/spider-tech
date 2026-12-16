#!/bin/bash
# Roda os testes das regras no emulador do Firestore (precisa de Java e do firebase-tools)
cd "$(dirname "$0")/.." || exit 1
FB="${FIREBASE:-npx -y firebase-tools@15}"
JAVA_HOME="${JAVA_HOME:-$HOME/jdk21}" PATH="${JAVA_HOME:-$HOME/jdk21}/bin:$PATH" \
  $FB emulators:exec --only firestore --project demo-patrickfernando "cd tests && npm test"
