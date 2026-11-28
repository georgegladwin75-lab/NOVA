cmake_minimum_required(VERSION 3.22.1)
project(nova_llama LANGUAGES C CXX)

include(FetchContent)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)
set(GGML_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(GGML_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)

set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)

# ZenteiQ's maintained llama.cpp fork includes Dhīr's tokenizer support.
# Pin an immutable commit so Android builds remain reproducible.
FetchContent_Declare(
    llama_cpp
    GIT_REPOSITORY https://github.com/zenteiq-research/llama.cpp.git
    GIT_TAG e4503163bdb5636369779bfebfee742deb2a3a61
    GIT_SHALLOW FALSE
    GIT_SUBMODULES_RECURSE TRUE
)

FetchContent_MakeAvailable(llama_cpp)

if(NOT TARGET llama)
    message(FATAL_ERROR "Dhīr-compatible llama.cpp did not provide the llama target.")
endif()

add_library(nova_llama SHARED nova_llama_jni.cpp)

target_link_libraries(
    nova_llama
    PRIVATE
    llama
    log
    android
)
